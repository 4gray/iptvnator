import type BetterSqlite3 from 'better-sqlite3';
import { restoreSurvivingChannelMetadata } from './epg-source-metadata';

/** Children are removed before their parent channels, in one transaction. */
export function clearAllEpgData(
    db: BetterSqlite3.Database,
    hasValidators: boolean
): void {
    db.exec('BEGIN');
    try {
        if (hasValidators) db.exec('DELETE FROM epg_http_cache');
        db.exec('DELETE FROM epg_programs');
        db.exec('DELETE FROM epg_channel_names');
        db.exec('DELETE FROM epg_channel_sources');
        db.exec('DELETE FROM epg_channels');
        db.exec('COMMIT');
    } catch (error) {
        // SQLITE_FULL can have rolled back the transaction already.
        if (db.inTransaction) db.exec('ROLLBACK');
        throw error;
    }
}

export function clearEpgSource(
    db: BetterSqlite3.Database,
    sourceUrl: string,
    hasValidators: boolean
): void {
    const normalizedSourceUrl = sourceUrl.trim();
    if (!normalizedSourceUrl) {
        return;
    }

    const deleteProgramsForSourceStmt = db.prepare(`
            DELETE FROM epg_programs WHERE source_url = ?
        `);

    const deleteOrphanChannelsForSourceStmt = db.prepare(`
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

    const clearSource = db.transaction((url: string) => {
        // Capture affected IDs while removed-source provenance still exists.
        restoreSurvivingChannelMetadata(db, url);
        if (hasValidators)
            db.prepare('DELETE FROM epg_http_cache WHERE source_url = ?').run(
                url
            );
        deleteProgramsForSourceStmt.run(url);
        db.prepare('DELETE FROM epg_channel_names WHERE source_url = ?').run(
            url
        );
        db.prepare('DELETE FROM epg_channel_sources WHERE source_url = ?').run(
            url
        );
        deleteOrphanChannelsForSourceStmt.run(url);
    });

    // Reserve the writer before reading metadata to avoid a stale WAL snapshot.
    clearSource.immediate(normalizedSourceUrl);
}
