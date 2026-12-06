import type BetterSqlite3 from 'better-sqlite3';

/** Restore the surviving source metadata before removing this source's provenance. */
export function restoreSurvivingChannelMetadata(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    keepArchivedNames = false
): void {
    // Existing global rows cannot be backfilled: their last metadata writer may
    // differ from source_url. Only imports recorded in the ledger prove origin.
    const survivingValue = (column: string) => `(
        SELECT ${column} FROM epg_channel_sources
        WHERE channel_id = epg_channels.id AND source_url != @sourceUrl
        ORDER BY write_order DESC, updated_at DESC, source_url LIMIT 1
    )`;
    const archivedName = `CASE WHEN @keepArchivedNames AND EXISTS (
        SELECT 1 FROM epg_programs
        WHERE channel_id = epg_channels.id AND source_url = @sourceUrl
    ) THEN COALESCE((
        SELECT display_name FROM epg_channel_sources
        WHERE channel_id = epg_channels.id AND source_url = @sourceUrl
    ), CASE WHEN epg_channels.source_url = @sourceUrl AND epg_channels.updated_at IS NULL
            THEN epg_channels.display_name END) END`;
    db.prepare(
        `
        UPDATE epg_channels SET
            display_name = COALESCE(${survivingValue('display_name')}, ${archivedName}, id),
            icon_url = ${survivingValue('icon_url')},
            url = ${survivingValue('url')},
            updated_at = ${survivingValue('updated_at')},
            source_url = COALESCE(${survivingValue('source_url')}, (
                SELECT source_url FROM epg_programs
                WHERE channel_id = epg_channels.id AND source_url != @sourceUrl
                ORDER BY source_url LIMIT 1
            ), @sourceUrl)
        WHERE source_url = @sourceUrl
            OR id IN (SELECT channel_id FROM epg_channel_sources WHERE source_url = @sourceUrl)
            OR id IN (SELECT channel_id FROM epg_programs WHERE source_url = @sourceUrl)
    `
    ).run({ sourceUrl, keepArchivedNames: keepArchivedNames ? 1 : 0 });
}
