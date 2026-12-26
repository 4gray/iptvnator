import type BetterSqlite3 from 'better-sqlite3';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import {
    clearAllEpgData,
    clearEpgSource,
    EpgImportWriter,
} from '@iptvnator/shared/epg-store';
import { ensureEpgCache } from './epg-cache-migration';

/** Only the desktop worker owns cache migration and the profile connection. */
function openGuide(
    Database: typeof BetterSqlite3,
    isolated: boolean,
    operation: 'import' | 'clear',
    progress?: () => void
) {
    const file = getIptvnatorDatabasePath();
    const db = new Database(
        isolated ? ensureEpgCache(Database, file, operation, progress) : file
    );
    const catalogPath = isolated && db.name !== file ? file : undefined;
    return { db, catalogPath };
}

export class EpgDatabase extends EpgImportWriter {
    constructor(
        Database: typeof BetterSqlite3,
        isolated = false,
        progress?: () => void
    ) {
        const { db, catalogPath } = openGuide(
            Database,
            isolated,
            'import',
            progress
        );
        try {
            super(db, { catalogPath, httpCache: !!catalogPath });
        } catch (error) {
            db.close();
            throw error;
        }
    }

    close(): void {
        this.db.close();
    }
}

abstract class EpgClearOperation {
    protected readonly db: BetterSqlite3.Database;
    protected readonly hasValidators: boolean;

    constructor(
        Database: typeof BetterSqlite3,
        isolated: boolean,
        all: boolean
    ) {
        const { db, catalogPath } = openGuide(Database, isolated, 'clear');
        this.db = db;
        this.hasValidators = !!catalogPath;
        // A full clear deletes children first. Let SQLite release entire b-trees.
        db.pragma(all ? 'foreign_keys = OFF' : 'foreign_keys = ON');
        db.pragma('busy_timeout = 5000');
    }

    close(): void {
        this.db.close();
    }
}

export class EpgDatabaseClearOperation extends EpgClearOperation {
    constructor(Database: typeof BetterSqlite3, isolated = false) {
        super(Database, isolated, true);
    }
    run(): void {
        clearAllEpgData(this.db, this.hasValidators);
    }
}

export class EpgDatabaseSourceClearOperation extends EpgClearOperation {
    constructor(Database: typeof BetterSqlite3, isolated = false) {
        super(Database, isolated, false);
    }
    run(sourceUrl: string): void {
        clearEpgSource(this.db, sourceUrl, this.hasValidators);
    }
}
