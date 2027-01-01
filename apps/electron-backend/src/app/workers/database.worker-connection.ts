import type BetterSqlite3 from 'better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import {
    registerEpgChannelKeyFoldFunction,
    registerEpgTimestampFunction,
} from '@iptvnator/shared/database/epg-time';
import {
    closeEpgReader,
    epgReader,
} from '@iptvnator/shared/database/epg-cache';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { parentPort, workerData } from 'worker_threads';
import { resolveWorkerBusyTimeoutMs } from './database-worker-busy-timeout';
import type { AppDatabase } from '../database/database.types';
import {
    getNativeModuleSearchPaths,
    getWorkerDataNativeModuleSearchPaths,
    loadNativeModuleFromSearchPaths,
    registerNativeModuleSearchPaths,
} from './worker-runtime-paths';
import {
    isSqlStatementCountEnabled,
    isSqlTraceEnabled,
    trace,
    traceSqlStatement,
} from '../services/debug-trace';
import {
    countSqlStatementExecutions,
    createSqlStatementCountReporter,
} from './database-worker-sql-statement-count';

let drizzleFactory:
    (typeof import('drizzle-orm/better-sqlite3'))['drizzle'] | undefined;

const nativeModuleSearchPaths = [
    ...getWorkerDataNativeModuleSearchPaths(workerData),
    ...getNativeModuleSearchPaths({
        resourcesPath: (process as NodeJS.Process & { resourcesPath?: string })
            .resourcesPath,
    }),
];

registerNativeModuleSearchPaths(nativeModuleSearchPaths);

function loadBetterSqlite3(): typeof BetterSqlite3 {
    return loadNativeModuleFromSearchPaths({
        moduleName: 'better-sqlite3',
        loggerLabel: '[DB Worker]',
        searchPaths: nativeModuleSearchPaths,
        fallbackRequire: () =>
            require('better-sqlite3') as typeof BetterSqlite3,
    });
}

function getDrizzleFactory(): (typeof import('drizzle-orm/better-sqlite3'))['drizzle'] {
    if (drizzleFactory) {
        return drizzleFactory;
    }

    // Require drizzle only after native lookup paths have been registered.
    // Its better-sqlite3 driver resolves the native package at module load time.
    drizzleFactory = require('drizzle-orm/better-sqlite3')
        .drizzle as (typeof import('drizzle-orm/better-sqlite3'))['drizzle'];

    return drizzleFactory;
}

export const Database = loadBetterSqlite3();
const startup = workerData as
    { epgSearchOnly?: boolean; epgDatabasePath?: string } | undefined;
export const isEpgSearchWorker = startup?.epgSearchOnly === true;

let db: (AppDatabase & { $client: BetterSqlite3.Database }) | null = null;
let sqlite: BetterSqlite3.Database | null = null;

const sqlTrace = isSqlTraceEnabled()
    ? (sql?: unknown) => traceSqlStatement('sql-worker', sql)
    : undefined;

export function getWorkerSqlite(): BetterSqlite3.Database {
    if (!sqlite) throw new Error('Worker database is unavailable');
    return isEpgSearchWorker ? epgReader(sqlite, sqlTrace) : sqlite;
}

/**
 * Refreshes SQLite's query-planner statistics after bulk catalog mutations so
 * queries on freshly imported portals pick category-driven plans immediately
 * instead of waiting for app shutdown. Advisory only — never fails the caller.
 */
export function optimizeWorkerDatabase(): void {
    if (!sqlite || isEpgSearchWorker) {
        return;
    }

    try {
        sqlite.pragma('optimize');
    } catch {
        // Advisory only; never block or fail a completed catalog mutation.
    }
}

// IPTVNATOR_PERF_CAPTURE=1 with IPTVNATOR_PERF_COUNT_SQL=1 only: the main
// process keeps the running total.
const sqlStatementCount = isSqlStatementCountEnabled()
    ? createSqlStatementCountReporter((message) =>
          parentPort?.postMessage(message)
      )
    : null;

/**
 * Posts the statements counted since the last flush. The worker calls this
 * before every other message so a response never overtakes its statements.
 */
export function flushWorkerSqlStatementCount(): void {
    sqlStatementCount?.flush();
}

export async function getWorkerDatabase(): Promise<AppDatabase> {
    if (db) {
        // A long-lived reader can predate the first import.
        if (isEpgSearchWorker && sqlite && db.$client !== getWorkerSqlite()) {
            db = getDrizzleFactory()(getWorkerSqlite(), { schema });
        }
        return db;
    }

    const filePath = isEpgSearchWorker
        ? startup?.epgDatabasePath
        : getIptvnatorDatabasePath();
    if (!filePath) throw new Error('EPG database path is required');
    sqlite = new Database(filePath, {
        readonly: isEpgSearchWorker,
        verbose: sqlTrace,
    });
    if (sqlStatementCount) {
        countSqlStatementExecutions(sqlite, sqlStatementCount.record);
    }
    registerEpgTimestampFunction(sqlite);
    registerEpgChannelKeyFoldFunction(sqlite);
    sqlite.pragma('foreign_keys = ON');
    if (!isEpgSearchWorker) {
        sqlite.pragma('journal_mode = WAL');
        sqlite.pragma('synchronous = NORMAL');
    }
    sqlite.pragma(
        `busy_timeout = ${resolveWorkerBusyTimeoutMs(isEpgSearchWorker)}`
    );
    sqlite.pragma('cache_size = -64000');
    sqlite.pragma(
        isEpgSearchWorker ? 'temp_store = FILE' : 'temp_store = MEMORY'
    );
    sqlite.pragma('mmap_size = 268435456');

    if (isSqlTraceEnabled()) {
        trace('sql-worker', 'open', {
            filePath,
        });
    }

    db = getDrizzleFactory()(getWorkerSqlite(), { schema });
    return db;
}

export function closeWorkerDatabase(): void {
    if (!sqlite) {
        return;
    }

    try {
        if (!isEpgSearchWorker) sqlite.pragma('optimize');
    } catch {
        // Optimize is advisory; never block close on it.
    }

    closeEpgReader(sqlite);
    sqlite.close();

    if (isSqlTraceEnabled()) {
        trace('sql-worker', 'close');
    }

    sqlite = null;
    db = null;
}
