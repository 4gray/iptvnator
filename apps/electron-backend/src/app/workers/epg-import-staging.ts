import type BetterSqlite3 from 'better-sqlite3';
import {
    CREATE_EPG_START_INSTANT_INDEX,
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
    epgCacheReady,
} from '@iptvnator/shared/database/epg-cache';
import { EpgImportCancelledError } from './epg-cancel-signal';
import { prepareEpgCoverage } from './epg-import-coverage';
import {
    epgProgrammeTitle,
    type ParsedChannel,
    type ParsedProgram,
} from './epg-streaming-parser';

type StagedRow = { sequence: number; payload: string };

export interface EpgCommitCancelHooks {
    shouldAbort?: () => boolean;
    onBeforeCommit?: () => boolean;
}

// Build secondary indexes once for a large first load. Use only our
// definitions, keeping the unique key, optional indexes and rollback intact.
function deferEmptyGuideIndexes(
    db: BetterSqlite3.Database,
    total: number
): string[] {
    if (
        total < 10_000 ||
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1' ||
        !epgCacheReady(db) ||
        db.prepare('SELECT 1 FROM epg_programs LIMIT 1').get()
    )
        return [];

    const exists = db.prepare(
        "SELECT 1 FROM sqlite_schema WHERE type = 'index' AND name = ?"
    );
    const restore: string[] = [];
    for (const ddl of [
        ...EPG_CACHE_SCHEMA,
        ...EPG_CACHE_SOURCE_INDEXES,
        CREATE_EPG_START_INSTANT_INDEX,
    ]) {
        const name =
            /^CREATE INDEX IF NOT EXISTS (idx_epg_programs_\w+) ON epg_programs\(/.exec(
                ddl
            )?.[1];
        if (!name || !exists.get(name)) continue;
        db.exec(`DROP INDEX ${name}`);
        restore.push(ddl);
    }
    return restore;
}

// Only the placeholder count varies. Every provider value stays bound.
function prepareProgrammeBatch(db: BetterSqlite3.Database, size: number) {
    const values = Array(size).fill('(?,?,?,?,?,?,?,?,?)').join(',');
    return db.prepare(`
        WITH incoming(channel_id, start, stop, title, description, category, icon_url, rating, episode_num)
            AS (VALUES ${values})
        INSERT INTO epg_import_programmes
            (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, start_at, stop_at)
        SELECT *, unixepoch(start, 'subsec'), unixepoch(stop, 'subsec')
        FROM incoming
        WHERE unixepoch(start, 'subsec') IS NOT NULL
          AND (stop = '' OR unixepoch(start, 'subsec') < unixepoch(stop, 'subsec'))
        ON CONFLICT (channel_id, start_at, title) DO UPDATE SET
            start = excluded.start,
            stop = COALESCE(NULLIF(excluded.stop, ''), epg_import_programmes.stop),
            stop_at = COALESCE(excluded.stop_at, epg_import_programmes.stop_at),
            description = excluded.description,
            category = excluded.category,
            icon_url = excluded.icon_url,
            rating = excluded.rating,
            episode_num = excluded.episode_num
    `);
}

/** Keeps streamed batches off the live guide until the entire XML is valid. */
export class EpgImportStaging {
    private committed = false;
    private readonly stageChannels: (rows: ParsedChannel[]) => void;
    private readonly stageProgrammes: (rows: ParsedProgram[]) => void;

    constructor(
        private readonly db: BetterSqlite3.Database,
        private readonly applyChannels: (
            rows: ParsedChannel[],
            clear: boolean
        ) => void,
        private readonly applyProgrammes: (first: number, last: number) => void,
        private readonly replaceCoveredProgrammes: (total: number) => void,
        private readonly preparePublication?: () => void
    ) {
        // Connection-private, file-backed tables keep JS memory bounded and
        // hold no live-database write lock while the source is downloading.
        db.pragma('temp_store = FILE');
        db.pragma('temp.cache_size = -2048');
        db.exec(`
            CREATE TEMP TABLE epg_import_channels (
                sequence INTEGER PRIMARY KEY,
                channel_id TEXT NOT NULL,
                payload TEXT NOT NULL
            );
            CREATE INDEX temp.epg_import_channels_by_id
                ON epg_import_channels(channel_id);
            CREATE TEMP TABLE epg_import_programmes (
                sequence INTEGER PRIMARY KEY,
                channel_id TEXT NOT NULL,
                start TEXT NOT NULL,
                title TEXT NOT NULL,
                start_at REAL NOT NULL,
                stop_at REAL,
                stop TEXT NOT NULL,
                description TEXT,
                category TEXT,
                icon_url TEXT,
                rating TEXT,
                episode_num TEXT,
                UNIQUE (channel_id, start_at, title)
            );
            CREATE TEMP TABLE epg_import_matches (
                sequence INTEGER NOT NULL,
                priority INTEGER NOT NULL,
                cached_id INTEGER NOT NULL,
                start TEXT NOT NULL,
                stop TEXT NOT NULL,
                PRIMARY KEY (sequence, priority)
            ) WITHOUT ROWID;
            CREATE TEMP TABLE epg_import_coverage (
                channel_id TEXT NOT NULL,
                start_at REAL NOT NULL,
                stop_at REAL NOT NULL,
                PRIMARY KEY (channel_id, start_at)
            ) WITHOUT ROWID;
        `);
        const stageChannel = db.prepare(
            'INSERT INTO epg_import_channels (channel_id, payload) VALUES (@channelId, @payload)'
        );
        this.stageChannels = db.transaction((rows: ParsedChannel[]) => {
            for (const row of rows)
                stageChannel.run({
                    channelId: row.id,
                    payload: JSON.stringify(row),
                });
        });

        const batchSize =
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1' ? 1 : 250;
        const batch = prepareProgrammeBatch(db, batchSize);
        const single = batchSize === 1 ? batch : prepareProgrammeBatch(db, 1);
        this.stageProgrammes = db.transaction((rows: ParsedProgram[]) => {
            const args: (string | null)[] = [];
            for (let offset = 0; offset < rows.length;) {
                const full = offset + batchSize <= rows.length;
                const end = offset + (full ? batchSize : 1);
                args.length = 0;
                while (offset < end) {
                    const row = rows[offset++];
                    args.push(
                        row.channel,
                        row.start,
                        row.stop,
                        epgProgrammeTitle(row),
                        row.desc?.[0]?.value || null,
                        row.category?.[0]?.value || null,
                        row.icon?.[0]?.src || null,
                        row.rating?.[0]?.value || null,
                        row.episodeNum?.[0]?.value || null
                    );
                }
                (full ? batch : single).run(args);
            }
        });
    }

    insertChannels(rows: ParsedChannel[]): void {
        this.assertPending();
        this.stageChannels(rows);
    }

    insertPrograms(rows: ParsedProgram[]): void {
        this.assertPending();
        this.stageProgrammes(rows);
    }

    countProgrammes(): number {
        this.assertPending();
        return (
            this.db
                .prepare<[], number>(
                    'SELECT MAX(sequence) FROM temp.epg_import_programmes'
                )
                .pluck()
                .get() ?? 0
        );
    }

    commit(
        onCommitProgress?: (committedPrograms: number) => void,
        cancelHooks?: EpgCommitCancelHooks
    ): void {
        this.assertPending();
        this.assertNotCancelled(cancelHooks);
        const total = this.countProgrammes();
        prepareEpgCoverage(this.db, () => this.assertNotCancelled(cancelHooks));
        this.preparePublication?.();
        this.assertNotCancelled(cancelHooks);
        const publish = this.db.transaction(() => {
            let clear = true;
            this.readChannels((rows) => {
                this.assertNotCancelled(cancelHooks);
                this.applyChannels(rows, clear);
                clear = false;
            });
            this.assertNotCancelled(cancelHooks);
            this.replaceCoveredProgrammes(total);
            const indexes = deferEmptyGuideIndexes(this.db, total);
            // INTEGER PRIMARY KEY stays dense: staging only inserts or updates.
            for (let first = 1; first <= total; first += 1000) {
                this.assertNotCancelled(cancelHooks);
                const last = Math.min(first + 999, total);
                this.applyProgrammes(first, last);
                if (last % 10_000 === 0) onCommitProgress?.(last);
            }
            if (indexes.length) this.rebuildIndexes(indexes, cancelHooks);
            if (cancelHooks?.onBeforeCommit && !cancelHooks.onBeforeCommit()) {
                throw new EpgImportCancelledError();
            }
        });
        // Wait for the writer lock before touching the main schema. A
        // deferred WAL snapshot can become stale before the first write.
        publish.immediate();
        this.committed = true;
        // Closing the owning connection discards all temporary rows, including
        // after a parse error, failed commit or worker termination.
    }

    private rebuildIndexes(
        indexes: string[],
        hooks?: EpgCommitCancelHooks
    ): void {
        // SQLite also sizes the index sorter from the writer's page budget.
        const cache = this.db.pragma('cache_size', { simple: true }) as number;
        const reduce =
            cache < -4096 &&
            process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] !== '1';
        if (reduce) this.db.pragma('cache_size = -4096');
        try {
            for (const ddl of indexes) {
                this.assertNotCancelled(hooks);
                this.db.exec(ddl);
            }
        } finally {
            if (reduce) this.db.pragma(`cache_size = ${cache}`);
        }
    }

    private assertNotCancelled(cancelHooks?: EpgCommitCancelHooks): void {
        if (cancelHooks?.shouldAbort?.()) {
            throw new EpgImportCancelledError();
        }
    }

    private readChannels(apply: (rows: ParsedChannel[]) => void): void {
        const select = this.db.prepare(`
            SELECT sequence, payload FROM epg_import_channels
            WHERE sequence > ? ORDER BY sequence LIMIT 100
        `);
        let sequence = 0;
        for (;;) {
            const rows = select.all(sequence) as StagedRow[];
            if (rows.length === 0) return;
            apply(rows.map((row) => JSON.parse(row.payload) as ParsedChannel));
            sequence = rows[rows.length - 1].sequence;
        }
    }

    private assertPending(): void {
        if (this.committed) throw new Error('EPG import has already committed');
    }
}
