import type BetterSqlite3 from 'better-sqlite3';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { ensureEpgCache } from './epg-cache-migration';
import { restoreSurvivingChannelMetadata } from './epg-source-metadata';

export class EpgDatabaseClearOperation {
    private readonly db: BetterSqlite3.Database;
    private readonly hasValidators: boolean;

    constructor(Database: typeof BetterSqlite3, isolated = false) {
        const file = getIptvnatorDatabasePath();
        this.db = new Database(
            isolated ? ensureEpgCache(Database, file, 'clear') : file
        );
        this.hasValidators = isolated && this.db.name !== file;
        // All child tables are cleared first. Let SQLite release their
        // b-trees directly instead of journalling a delete for every row.
        this.db.pragma('foreign_keys = OFF');
        this.db.pragma('busy_timeout = 5000');
    }

    run(): void {
        this.db.exec('BEGIN');
        try {
            if (this.hasValidators) this.db.exec('DELETE FROM epg_http_cache');
            this.db.exec('DELETE FROM epg_programs');
            this.db.exec('DELETE FROM epg_channel_names');
            this.db.exec('DELETE FROM epg_channel_sources');
            this.db.exec('DELETE FROM epg_channels');
            this.db.exec('COMMIT');
        } catch (error) {
            // SQLITE_FULL can have rolled back the transaction already.
            if (this.db.inTransaction) this.db.exec('ROLLBACK');
            throw error;
        }
    }

    close(): void {
        this.db.close();
    }
}

export class EpgDatabaseSourceClearOperation {
    private readonly db: BetterSqlite3.Database;
    private readonly hasValidators: boolean;
    private readonly deleteProgramsForSourceStmt: BetterSqlite3.Statement;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3, isolated = false) {
        const file = getIptvnatorDatabasePath();
        this.db = new Database(
            isolated ? ensureEpgCache(Database, file, 'clear') : file
        );
        this.db.pragma('foreign_keys = ON');
        this.hasValidators = isolated && this.db.name !== file;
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
            if (this.hasValidators)
                this.db
                    .prepare('DELETE FROM epg_http_cache WHERE source_url = ?')
                    .run(url);
            this.deleteProgramsForSourceStmt.run(url);
            this.db
                .prepare('DELETE FROM epg_channel_names WHERE source_url = ?')
                .run(url);
            this.db
                .prepare('DELETE FROM epg_channel_sources WHERE source_url = ?')
                .run(url);
            this.deleteOrphanChannelsForSourceStmt.run(url);
        });

        // Reserve the writer before reading metadata to avoid a stale WAL snapshot.
        clearSource.immediate(normalizedSourceUrl);
    }

    close(): void {
        this.db.close();
    }
}
