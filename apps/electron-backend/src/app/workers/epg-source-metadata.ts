import type BetterSqlite3 from 'better-sqlite3';
import { retainedProgrammeStart } from './epg-import-coverage';

// Seek once per channel instead of reading every airing for the source.
export function programmeChannelIdsSql(db: BetterSqlite3.Database): string {
    if (
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1' ||
        !db
            .prepare(
                "SELECT 1 FROM main.sqlite_schema WHERE type = 'index' AND name = 'idx_epg_programs_source_time_range'"
            )
            .get()
    ) {
        return 'SELECT DISTINCT channel_id AS channelId FROM epg_programs WHERE source_url = @sourceUrl';
    }

    return `WITH RECURSIVE channels(id) AS (
        SELECT MIN(channel_id) FROM epg_programs WHERE source_url = @sourceUrl
        UNION ALL
        SELECT (SELECT MIN(channel_id) FROM epg_programs
                WHERE source_url = @sourceUrl AND channel_id > channels.id)
        FROM channels WHERE id IS NOT NULL
    ) SELECT id AS channelId FROM channels WHERE id IS NOT NULL`;
}

/** Restore the surviving source metadata before removing this source's provenance. */
export function restoreSurvivingChannelMetadata(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    archiveCutoff?: number
): void {
    // Existing global rows cannot be backfilled: their last metadata writer may
    // differ from source_url. Only imports recorded in the ledger prove origin.
    // Restore while cached programmes still identify the affected legacy
    // channels, but count this source's archived snapshot only if a listing
    // will survive the expiry that follows the restore.
    const refreshedArchive =
        archiveCutoff !== undefined
            ? `OR EXISTS (
              SELECT 1 FROM epg_programs AS programme
              WHERE programme.channel_id = snapshot.channel_id
                AND programme.source_url = @sourceUrl
                AND ${retainedProgrammeStart('programme.start')}
          )`
            : '';
    const match = `snapshot.channel_id = epg_channels.id
          AND (snapshot.source_url != @sourceUrl ${refreshedArchive})`;
    const rank = `ORDER BY snapshot.updated_at IS NULL, snapshot.write_order DESC,
                 snapshot.updated_at DESC, snapshot.source_url LIMIT 1`;
    const legacy = process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1';
    const value = (column: string) =>
        legacy
            ? `(SELECT ${column} FROM epg_channel_sources AS snapshot WHERE ${match} ${rank})`
            : `snapshot.${column}`;
    // The single seed row keeps the ID and source fallbacks even when there
    // is no surviving snapshot. Nullable fields all belong to the same winner.
    const winner = legacy
        ? ''
        : `FROM (SELECT 1) LEFT JOIN epg_channel_sources AS snapshot ON ${match} ${rank}`;
    db.prepare(
        `
        UPDATE epg_channels SET
            (display_name, icon_url, url, updated_at, source_url) = (
                SELECT COALESCE(${value('display_name')}, epg_channels.id),
                    ${value('icon_url')}, ${value('url')}, ${value('updated_at')},
                    COALESCE(${value('source_url')}, (
                        SELECT source_url FROM epg_programs
                        WHERE channel_id = epg_channels.id AND source_url != @sourceUrl
                        ORDER BY source_url LIMIT 1
                    ), @sourceUrl)
                ${winner}
            )
        WHERE source_url = @sourceUrl
            OR id IN (SELECT channel_id FROM epg_channel_sources WHERE source_url = @sourceUrl)
            OR id IN (${programmeChannelIdsSql(db)})
    `
    ).run({ sourceUrl, archiveCutoff });
}
