import type BetterSqlite3 from 'better-sqlite3';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import {
    epgProgrammeTitle,
    type ParsedChannel,
    type ParsedProgram,
} from './epg-streaming-parser';
import { restoreSurvivingChannelMetadata } from './epg-source-metadata';
import { resolveEpgArchiveRetentionDays } from './epg-archive-retention';
import {
    DELETE_DUPLICATE_EPG_PROGRAMMES,
    DELETE_EXPIRED_EPG_PROGRAMMES,
    DELETE_EXPIRED_EPG_PROGRAMMES_FOR_IMPORT,
    DELETE_OVERLAPPED_EPG_PROGRAMMES,
    MATCH_CACHED_EPG_PROGRAMME_KEYS,
    RECONCILE_CACHED_EPG_PROGRAMME_KEYS,
} from './epg-import-coverage';
import { EpgImportStaging } from './epg-import-staging';

function archiveCutoffForRetentionDays(retentionDays: number): number {
    const cutoff = new Date();
    cutoff.setUTCHours(0, 0, 0, 0);
    cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
    return cutoff.getTime() / 1000;
}

/**
 * Database helper for worker-owned EPG operations.
 * Creates its own connection to avoid blocking the main thread.
 */
export class EpgDatabase {
    private readonly db: BetterSqlite3.Database;
    private readonly knownChannelIds = new Set<string>();
    private readonly insertChannelStmt: BetterSqlite3.Statement;
    private readonly insertChannelSourceStmt: BetterSqlite3.Statement;
    private readonly insertChannelNameStmt: BetterSqlite3.Statement;
    private readonly deleteChannelNamesStmt: BetterSqlite3.Statement;
    private readonly archiveChannelSourcesStmt: BetterSqlite3.Statement;
    private readonly deleteExpiredChannelSourcesStmt: BetterSqlite3.Statement;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('foreign_keys = ON');
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('busy_timeout = 5000');
        registerEpgTimestampFunction(this.db);
        // Match the DB worker's WAL tuning so large multi-hundred-thousand-row
        // EPG commits don't thrash a 2 MiB default page cache or fsync every
        // checkpoint while holding the single SQLite writer lock. Kill switch:
        // set IPTVNATOR_DISABLE_EPG_WAL_TUNING=1 to revert to SQLite defaults.
        if (process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] !== '1') {
            this.db.pragma('synchronous = NORMAL');
            this.db.pragma('cache_size = -64000');
            this.db.pragma('mmap_size = 268435456');
        }

        this.insertChannelStmt = this.db.prepare(`
            INSERT INTO epg_channels (id, display_name, icon_url, url, source_url, updated_at)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            ON CONFLICT(id) DO UPDATE SET
                display_name = excluded.display_name,
                icon_url = excluded.icon_url,
                url = excluded.url,
                updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        `);

        // Allocated under the same SQLite write transaction as the channel
        // upsert: ties and clock rollbacks cannot reorder surviving writers.
        this.insertChannelSourceStmt = this.db.prepare(`
            INSERT INTO epg_channel_sources
                (channel_id, display_name, icon_url, url, source_url, updated_at, write_order)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
                (SELECT COALESCE(MAX(write_order), 0) + 1
                 FROM epg_channel_sources WHERE channel_id = ?))
            ON CONFLICT(channel_id, source_url) DO UPDATE SET
                display_name = excluded.display_name,
                icon_url = excluded.icon_url,
                url = excluded.url,
                updated_at = excluded.updated_at,
                write_order = excluded.write_order
        `);
        this.insertChannelNameStmt = this.db.prepare(`
            INSERT OR IGNORE INTO epg_channel_names
                (channel_id, source_url, display_name)
            VALUES (?, ?, ?)
        `);
        this.deleteChannelNamesStmt = this.db.prepare(
            'DELETE FROM epg_channel_names WHERE source_url = ?'
        );

        this.archiveChannelSourcesStmt = this.db.prepare(`
            UPDATE epg_channel_sources SET updated_at = NULL
            WHERE source_url = ? AND updated_at IS NOT NULL
        `);
        this.deleteExpiredChannelSourcesStmt = this.db.prepare(`
            DELETE FROM epg_channel_sources WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1 FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channel_sources.channel_id
                    AND epg_programs.source_url = epg_channel_sources.source_url
              )
        `);

        this.deleteOrphanChannelsForSourceStmt = this.db.prepare(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);
    }

    /**
     * Insert a batch of channels. The first batch of a refresh replaces source
     * metadata and prunes the expired archive in the publication transaction.
     */
    insertChannels(
        channels: ParsedChannel[],
        sourceUrl: string,
        refreshSource = false
    ): void {
        this.writeChannelBatch(
            channels,
            sourceUrl,
            refreshSource,
            DELETE_EXPIRED_EPG_PROGRAMMES
        );
    }

    private writeChannelBatch(
        channels: ParsedChannel[],
        sourceUrl: string,
        refreshSource: boolean,
        expireProgrammesSql: string,
        retentionDays?: number
    ): void {
        const archiveCutoff = refreshSource
            ? archiveCutoffForRetentionDays(
                  retentionDays ??
                      resolveEpgArchiveRetentionDays(this.db, sourceUrl)
              )
            : undefined;
        const applyBatch = (batch: ParsedChannel[]) => {
            if (refreshSource && archiveCutoff !== undefined) {
                this.db
                    .prepare('DROP INDEX IF EXISTS idx_epg_programs_dedup')
                    .run();
                this.archiveChannelSourcesStmt.run(sourceUrl);
                restoreSurvivingChannelMetadata(
                    this.db,
                    sourceUrl,
                    archiveCutoff
                );
                this.db
                    .prepare(expireProgrammesSql)
                    .run({ sourceUrl, archiveCutoff });
                this.deleteExpiredChannelSourcesStmt.run(sourceUrl);
                this.deleteChannelNamesStmt.run(sourceUrl);
                this.deleteOrphanChannelsForSourceStmt.run(sourceUrl);
                this.knownChannelIds.clear();
            }

            for (const channel of batch) {
                const displayName =
                    channel.displayName?.[0]?.value || channel.id;
                const iconUrl = channel.icon?.[0]?.src || null;
                const url = channel.url?.[0] || null;

                this.insertChannelStmt.run(
                    channel.id,
                    displayName,
                    iconUrl,
                    url,
                    sourceUrl
                );
                this.insertChannelSourceStmt.run(
                    channel.id,
                    displayName,
                    iconUrl,
                    url,
                    sourceUrl,
                    channel.id
                );
                const displayNames = new Set(
                    (channel.displayName ?? [])
                        .map(({ value }) => value.trim())
                        .filter(Boolean)
                );
                if (!displayNames.size) displayNames.add(displayName.trim());
                for (const name of displayNames) {
                    if (name) {
                        this.insertChannelNameStmt.run(
                            channel.id,
                            sourceUrl,
                            name
                        );
                    }
                }
                this.knownChannelIds.add(channel.id);
            }
        };

        if (this.db.inTransaction) {
            applyBatch(channels);
            return;
        }

        const insertMany = this.db.transaction(applyBatch);
        insertMany(channels);
    }

    /**
     * Insert programs for channels already seen during the current parse.
     */
    insertPrograms(
        programs: ParsedProgram[],
        sourceUrl: string,
        strict = false
    ): number {
        return this.writeProgrammeBatch(
            programs,
            sourceUrl,
            strict,
            this.prepareProgramInsert(this.hasProgramDedupIndex())
        );
    }

    private writeProgrammeBatch(
        programs: ParsedProgram[],
        sourceUrl: string,
        strict: boolean,
        insertProgramme: BetterSqlite3.Statement
    ): number {
        let insertedCount = 0;

        const applyBatch = (batch: ParsedProgram[]) => {
            for (const program of batch) {
                if (!this.knownChannelIds.has(program.channel)) continue;

                const title = epgProgrammeTitle(program);
                const description = program.desc?.[0]?.value || null;
                const category = program.category?.[0]?.value || null;
                const iconUrl = program.icon?.[0]?.src || null;
                const rating = program.rating?.[0]?.value || null;
                const episodeNum = program.episodeNum?.[0]?.value || null;

                try {
                    insertProgramme.run(
                        program.channel,
                        program.start,
                        program.stop,
                        title,
                        description,
                        category,
                        iconUrl,
                        rating,
                        episodeNum,
                        sourceUrl
                    );
                    insertedCount++;
                } catch (error) {
                    if (strict) throw error;
                    // Skip individual failures such as FK constraint errors.
                }
            }
        };

        if (this.db.inTransaction) {
            applyBatch(programs);
            return insertedCount;
        }

        const insertMany = this.db.transaction(applyBatch);
        insertMany(programs);
        return insertedCount;
    }

    createImport(sourceUrl: string): EpgImportStaging {
        let upsertProgramme: BetterSqlite3.Statement;
        let retentionDays: number | undefined;
        return new EpgImportStaging(
            this.db,
            (channels, clear) =>
                this.writeChannelBatch(
                    channels,
                    sourceUrl,
                    clear,
                    DELETE_EXPIRED_EPG_PROGRAMMES_FOR_IMPORT,
                    retentionDays
                ),
            (programmes) => {
                this.writeProgrammeBatch(
                    programmes,
                    sourceUrl,
                    true,
                    upsertProgramme
                );
            },
            () => {
                // Reconcile and remove covered variants before enforcing
                // uniqueness. Opening a legacy DB leaves its archive intact.
                this.db
                    .prepare(MATCH_CACHED_EPG_PROGRAMME_KEYS)
                    .run({ sourceUrl });
                this.db.exec(RECONCILE_CACHED_EPG_PROGRAMME_KEYS);
                this.db
                    .prepare(DELETE_OVERLAPPED_EPG_PROGRAMMES)
                    .run({ sourceUrl });
                if (!this.hasProgramDedupIndex()) {
                    this.db.prepare(DELETE_DUPLICATE_EPG_PROGRAMMES).run();
                    this.db.exec(`CREATE UNIQUE INDEX idx_epg_programs_dedup_v2
                        ON epg_programs(channel_id, start, title, source_url)`);
                }
                upsertProgramme = this.prepareProgramInsert(true);
            },
            // Scanning playlist/catalog payloads can take time on large
            // libraries; resolve the cutoff before the writer lock begins.
            () => {
                retentionDays = resolveEpgArchiveRetentionDays(
                    this.db,
                    sourceUrl
                );
            }
        );
    }

    close(): void {
        this.db.close();
    }

    private prepareProgramInsert(upsert: boolean): BetterSqlite3.Statement {
        return this.db.prepare(
            upsert
                ? `INSERT INTO epg_programs (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET
                       stop = COALESCE(NULLIF(excluded.stop, ''), epg_programs.stop),
                       description = excluded.description,
                       category = excluded.category,
                       icon_url = excluded.icon_url,
                       rating = excluded.rating,
                       episode_num = excluded.episode_num
                   WHERE (excluded.stop <> '' AND stop IS NOT excluded.stop)
                      OR description IS NOT excluded.description
                      OR category IS NOT excluded.category
                      OR icon_url IS NOT excluded.icon_url
                      OR rating IS NOT excluded.rating
                      OR episode_num IS NOT excluded.episode_num`
                : `INSERT INTO epg_programs (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
    }

    private hasProgramDedupIndex(): boolean {
        return Boolean(
            this.db
                .prepare(
                    `SELECT 1 FROM sqlite_master
            WHERE type = 'index' AND name = 'idx_epg_programs_dedup_v2'`
                )
                .get()
        );
    }
}

export class EpgDatabaseClearOperation {
    private readonly db: BetterSqlite3.Database;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('busy_timeout = 5000');
    }

    run(): void {
        this.db.exec('BEGIN');
        try {
            this.db.exec('DELETE FROM epg_programs');
            this.db.exec('DELETE FROM epg_channel_names');
            this.db.exec('DELETE FROM epg_channel_sources');
            this.db.exec('DELETE FROM epg_channels');
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
    }

    close(): void {
        this.db.close();
    }
}

export class EpgDatabaseSourceClearOperation {
    private readonly db: BetterSqlite3.Database;
    private readonly deleteProgramsForSourceStmt: BetterSqlite3.Statement;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('foreign_keys = ON');
        this.db.pragma('busy_timeout = 5000');

        this.deleteProgramsForSourceStmt = this.db.prepare(`
            DELETE FROM epg_programs WHERE source_url = ?
        `);

        this.deleteOrphanChannelsForSourceStmt = this.db.prepare(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);
    }

    run(sourceUrl: string): void {
        const normalizedSourceUrl = sourceUrl.trim();
        if (!normalizedSourceUrl) {
            return;
        }

        const clearSource = this.db.transaction((url: string) => {
            // Capture affected IDs while removed-source provenance still exists.
            restoreSurvivingChannelMetadata(this.db, url);
            this.deleteProgramsForSourceStmt.run(url);
            this.db
                .prepare('DELETE FROM epg_channel_names WHERE source_url = ?')
                .run(url);
            this.db
                .prepare('DELETE FROM epg_channel_sources WHERE source_url = ?')
                .run(url);
            this.deleteOrphanChannelsForSourceStmt.run(url);
        });

        clearSource(normalizedSourceUrl);
    }

    close(): void {
        this.db.close();
    }
}
