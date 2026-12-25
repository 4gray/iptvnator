import type BetterSqlite3 from 'better-sqlite3';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import {
    epgProgrammeTitle,
    type ParsedChannel,
    type ParsedProgram,
} from '@iptvnator/shared/epg-parser';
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
import {
    EXPIRE_BY_ID,
    REMOVE_OVERLAPS_BY_ID,
    applySparseReschedules,
    prepareEpgDelta,
} from './epg-import-delta';
import { ensureEpgCache } from './epg-cache-migration';
import { EpgRevalidation } from './epg-revalidation';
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
    private readonly catalogPath?: string;
    private readonly knownChannelIds = new Set<string>();
    private readonly insertChannelStmt: BetterSqlite3.Statement;
    private readonly insertChannelSourceStmt: BetterSqlite3.Statement;
    private readonly insertChannelNameStmt: BetterSqlite3.Statement;
    private readonly deleteChannelNamesStmt: BetterSqlite3.Statement;
    private readonly archiveChannelSourcesStmt: BetterSqlite3.Statement;
    private readonly deleteExpiredChannelSourcesStmt: BetterSqlite3.Statement;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3, isolated = false, progress?: () => void) {
        const file = getIptvnatorDatabasePath();
        this.db = new Database(
            isolated ? ensureEpgCache(Database, file, 'import', progress) : file
        );
        if (isolated && this.db.name !== file) this.catalogPath = file;
        this.db.pragma('foreign_keys = ON');
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('busy_timeout = 5000');
        registerEpgTimestampFunction(this.db);
        if (process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] !== '1') {
            this.db.pragma('synchronous = NORMAL');
            // Large scans otherwise retain both the page cache and mapped
            // archive pages for each import. Readers use their own connection.
            const legacy =
                process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1';
            this.db.pragma(
                legacy ? 'cache_size = -64000' : 'cache_size = -8192'
            );
            this.db.pragma(legacy ? 'mmap_size = 268435456' : 'mmap_size = 0');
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
        archiveCutoff = refreshSource ? this.cutoff(sourceUrl) : undefined
    ): void {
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
        const insertProgramme = this.prepareProgramInsert(
            this.hasProgramDedupIndex()
        );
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

    private cutoff(sourceUrl: string): number {
        return archiveCutoffForRetentionDays(
            resolveEpgArchiveRetentionDays(this.db, sourceUrl, this.catalogPath)
        );
    }

    revalidation(sourceUrl: string): EpgRevalidation | undefined {
        if (!this.catalogPath || !/^https?:/i.test(sourceUrl.trim()))
            return undefined;
        return new EpgRevalidation(this.db, sourceUrl, () =>
            this.cutoff(sourceUrl)
        );
    }

    createImport(
        sourceUrl: string,
        validation?: EpgRevalidation
    ): EpgImportStaging {
        let upsertProgramme: BetterSqlite3.Statement | undefined;
        let prepared: ReturnType<typeof prepareEpgDelta>;
        let delta = false;
        let cutoff: number;
        return new EpgImportStaging(
            this.db,
            (channels, clear) => {
                if (clear) {
                    // Another cache writer may have committed since the preflight.
                    delta =
                        prepared !== undefined &&
                        prepared.version ===
                            this.db.pragma('main.data_version', {
                                simple: true,
                            });
                }
                this.writeChannelBatch(
                    channels,
                    sourceUrl,
                    clear,
                    delta
                        ? EXPIRE_BY_ID
                        : DELETE_EXPIRED_EPG_PROGRAMMES_FOR_IMPORT,
                    cutoff
                );
            },
            (first, last) => {
                upsertProgramme?.run({ sourceUrl, first, last });
            },
            (total, checkpointSql) => {
                let updateStop = true;
                if (delta && prepared) {
                    this.db.prepare(REMOVE_OVERLAPS_BY_ID).run();
                    // Keep metadata, archive cleanup and commit heartbeats
                    // even when no programme payload needs to be reread.
                    if (prepared.unchanged === total) {
                        upsertProgramme = undefined;
                        return;
                    }
                    updateStop = !applySparseReschedules(
                        this.db,
                        prepared.retimed,
                        total - prepared.unchanged
                    );
                } else {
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
                        this.db
                            .exec(`CREATE UNIQUE INDEX idx_epg_programs_dedup_v2
                        ON epg_programs(channel_id, start, title, source_url)`);
                    }
                }
                // Keep rowid order even when the channel index looks cheaper.
                upsertProgramme = this.prepareProgramInsert(
                    true,
                    `
                    SELECT channel_id, start, stop, title, description, category,
                           icon_url, rating, episode_num, @sourceUrl
                    FROM temp.epg_import_programmes NOT INDEXED
                    WHERE sequence BETWEEN @first AND @last
                      ${checkpointSql}
                      ${delta && prepared?.unchanged ? prepared.excludeUnchanged : ''}
                      AND channel_id IN (SELECT channel_id FROM temp.epg_import_channels)
                    ORDER BY sequence`,
                    updateStop
                );
            },
            // Scanning playlist/catalog payloads can take time on large
            // libraries; resolve the cutoff before the writer lock begins.
            (total) => {
                cutoff = validation?.cutoff ?? this.cutoff(sourceUrl);
                prepared =
                    process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1' &&
                    this.hasProgramDedupIndex()
                        ? prepareEpgDelta(
                              this.db,
                              sourceUrl,
                              new Date(cutoff * 1000).toISOString(),
                              total
                          )
                        : undefined;
            }
        );
    }

    close(): void {
        this.db.close();
    }

    private prepareProgramInsert(
        upsert: boolean,
        values = 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        updateStop = true
    ): BetterSqlite3.Statement {
        // Naming stop in SET rewrites three time indexes even for a description-only edit.
        const stopAssignment = updateStop
            ? "stop = COALESCE(NULLIF(excluded.stop, ''), epg_programs.stop),"
            : '';
        const conflict = upsert
            ? `ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET
                       ${stopAssignment}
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
            : '';
        return this.db
            .prepare(`INSERT INTO epg_programs (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url)
            ${values} ${conflict}`);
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

export {
    EpgDatabaseClearOperation,
    EpgDatabaseSourceClearOperation,
} from './epg-clear';
