import type BetterSqlite3 from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import {
    EPG_CACHE_KEY,
    EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY,
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
    activeEpgPath,
    epgCachePath,
    epgCacheReady,
    hasEpgStartSearchIndex,
    CREATE_EPG_START_INSTANT_INDEX,
} from '@iptvnator/shared/database/epg-cache';
import { CREATE_EPG_VALIDATORS } from '@iptvnator/shared/epg-store';

const PENDING = 'epg-cache:pending:v1';

const tables = {
    epg_channels: 'id, display_name, icon_url, url, source_url, updated_at',
    epg_channel_sources:
        'channel_id, source_url, display_name, icon_url, url, updated_at, write_order',
    epg_channel_names: 'channel_id, source_url, display_name',
    epg_programs:
        'id, channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url',
};

function copyGuide(
    cache: BetterSqlite3.Database,
    catalog: BetterSqlite3.Database,
    progress?: () => void
): void {
    // New files start in rollback-journal mode. The initial bulk insert
    // only appends pages, so no second copy of the archive goes into a WAL.
    // Leave a completed file's existing journal mode alone on retries.
    cache.pragma('synchronous = FULL');
    // SQLite also sizes index sort buffers from this page cache budget.
    cache.pragma('cache_size = -8192');
    cache.pragma('foreign_keys = ON');
    cache.prepare('ATTACH DATABASE ? AS catalog').run(catalog.name);
    // DEFERRED writes only to the cache. Acquiring its writer before
    // checking the version serializes concurrent source clears and imports.
    cache.transaction(() => {
        cache.exec(
            'CREATE TABLE IF NOT EXISTS epg_cache_version (version INTEGER PRIMARY KEY)'
        );
        const inserted = cache
            .prepare('INSERT OR IGNORE INTO main.epg_cache_version VALUES (1)')
            .run();
        if (inserted.changes === 0) return;
        cache.exec(CREATE_EPG_VALIDATORS);
        for (const sql of EPG_CACHE_SCHEMA) {
            if (sql.startsWith('CREATE TABLE')) cache.exec(sql);
        }
        for (const [table, columns] of Object.entries(tables)) {
            const copy = `INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM catalog.${table}`;
            if (table === 'epg_programs') {
                // Keep a single transaction. Seek past the last copied ID so
                // even sparse archives report progress without rereading rows.
                const batch = 50_000;
                const more = cache.prepare(
                    `${copy} WHERE id > (SELECT max(id) FROM main.epg_programs) ORDER BY id LIMIT ${batch}`
                );
                let rows = cache
                    .prepare(`${copy} ORDER BY id LIMIT ${batch}`)
                    .run();
                while (rows.changes === batch) {
                    progress?.();
                    rows = more.run();
                }
            } else {
                cache.exec(copy);
            }
            progress?.();
        }
        // Preserve the high-water mark even after the newest listing expired.
        cache.exec(`DELETE FROM main.sqlite_sequence WHERE name = 'epg_programs';
            INSERT INTO main.sqlite_sequence(name, seq)
                SELECT name, seq FROM catalog.sqlite_sequence WHERE name = 'epg_programs'`);
        for (const sql of [...EPG_CACHE_SCHEMA, ...EPG_CACHE_SOURCE_INDEXES]) {
            if (sql.startsWith('CREATE INDEX')) {
                cache.exec(sql);
                progress?.();
            }
        }
        if (
            catalog
                .prepare(
                    "SELECT 1 FROM sqlite_schema WHERE name = 'idx_epg_programs_dedup_v2'"
                )
                .get()
        ) {
            cache.exec(`CREATE UNIQUE INDEX main.idx_epg_programs_dedup_v2
                ON epg_programs(channel_id, start, title, source_url)`);
        }
        if (hasEpgStartSearchIndex(catalog))
            cache.exec(CREATE_EPG_START_INSTANT_INDEX);
    })();
    // Publish only after switching this file (never the attached catalogue)
    // to WAL so readers can stay open during subsequent imports.
    if (cache.pragma('main.journal_mode = WAL', { simple: true }) !== 'wal')
        throw new Error('Cannot enable WAL for the EPG cache');
}

/** The original remains authoritative until the independent file is durable. */
export function ensureEpgCache(
    Database: typeof BetterSqlite3,
    file: string,
    operation: 'import' | 'clear' = 'import',
    progress?: () => void
): string {
    const catalog = new Database(file, { fileMustExist: true });
    try {
        const current = activeEpgPath(catalog);
        if (current && existsSync(current)) {
            const opened = new Database(current, {
                readonly: true,
                fileMustExist: true,
            });
            try {
                if (epgCacheReady(opened)) return current;
            } finally {
                opened.close();
            }
        }
        if (
            !catalog
                .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'app_state'")
                .get()
        )
            return file;
        // Worker admission excludes a concurrent handoff. A clear invalidates
        // any unpublished snapshot, even when only one source is removed.
        if (!current && operation === 'clear') {
            const id = catalog
                .prepare<[string], string>(
                    'SELECT value FROM app_state WHERE key = ?'
                )
                .pluck()
                .get(PENDING);
            if (id) {
                const pending = epgCachePath(catalog, id);
                for (const suffix of ['-shm', '-wal', '-journal', '']) {
                    rmSync(pending + suffix, { force: true });
                }
                catalog
                    .prepare('DELETE FROM app_state WHERE key = ?')
                    .run(PENDING);
            }
            return file;
        }
        if (
            !current &&
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1' &&
            !catalog
                .prepare('SELECT 1 FROM app_state WHERE key = ?')
                .get(PENDING)
        )
            return file;
        // Startup tolerates a failed backfill and retries it next time.
        // Moving those rows now would leave that retry an empty catalogue.
        if (
            !current &&
            !catalog
                .prepare(
                    "SELECT 1 FROM app_state WHERE key = ? AND value = 'done'"
                )
                .get(EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY)
        )
            return file;
        const path =
            current ??
            catalog
                .transaction(() => {
                    const active = activeEpgPath(catalog);
                    if (active) return active;
                    catalog
                        .prepare(
                            'INSERT OR IGNORE INTO app_state(key, value) VALUES (?, ?)'
                        )
                        .run(PENDING, randomBytes(16).toString('hex'));
                    const id = catalog
                        .prepare<[string], string>(
                            'SELECT value FROM app_state WHERE key = ?'
                        )
                        .pluck()
                        .get(PENDING);
                    if (!id) throw new Error('Missing EPG cache identifier');
                    return epgCachePath(catalog, id);
                })
                .immediate();
        const cache = new Database(path, { timeout: 60000 });
        try {
            copyGuide(cache, catalog, progress);
        } finally {
            cache.close();
        }
        // No cross-file transaction. Once copied, move the pointer and
        // retire the four cache tables together. Manual bindings stay here.
        // This private connection deletes all child rows first. Avoiding
        // per-row FK checks lets SQLite truncate large b-trees in bulk.
        if (!current) {
            catalog.pragma('foreign_keys = OFF');
            // Truncation visits the whole archive. Mapping it brings almost
            // every old page into the process at handoff.
            catalog.pragma('mmap_size = 0');
            catalog
                .transaction(() => {
                    if (activeEpgPath(catalog)) return;
                    const moved = catalog
                        .prepare('UPDATE app_state SET key = ? WHERE key = ?')
                        .run(EPG_CACHE_KEY, PENDING);
                    if (moved.changes !== 1)
                        throw new Error('EPG cache activation failed');
                    catalog.exec(`DELETE FROM epg_programs;
                    DELETE FROM epg_channel_names;
                    DELETE FROM epg_channel_sources;
                    DELETE FROM epg_channels;`);
                })
                .immediate();
        }
        return path;
    } finally {
        catalog.close();
    }
}
