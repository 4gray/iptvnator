import type BetterSqlite3 from 'better-sqlite3';
import { retainedProgrammeStart } from './epg-import-coverage';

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
    const refreshedArchive = archiveCutoff !== undefined
        ? `OR EXISTS (
              SELECT 1 FROM epg_programs AS programme
              WHERE programme.channel_id = snapshot.channel_id
                AND programme.source_url = @sourceUrl
                AND ${retainedProgrammeStart('programme.start')}
          )`
        : '';
    const survivingValue = (column: string) => `(
        SELECT ${column} FROM epg_channel_sources AS snapshot
        WHERE snapshot.channel_id = epg_channels.id
          AND (snapshot.source_url != @sourceUrl ${refreshedArchive})
        ORDER BY snapshot.updated_at IS NULL, snapshot.write_order DESC,
                 snapshot.updated_at DESC, snapshot.source_url LIMIT 1
    )`;
    db.prepare(
        `
        UPDATE epg_channels SET
            display_name = COALESCE(${survivingValue('display_name')}, id),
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
    ).run({ sourceUrl, archiveCutoff });
}
