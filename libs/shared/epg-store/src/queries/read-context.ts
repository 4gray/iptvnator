import type { Database } from 'better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '@iptvnator/shared/database/schema';

export type EpgDatabase = BetterSQLite3Database<typeof schema> & {
    $client?: Database;
};

export interface EpgReadLogger {
    log(...args: unknown[]): void;
    error(...args: unknown[]): void;
}

/** The host supplies the active connection and retains all ownership of it. */
export interface EpgReadOptions {
    getDb: () => Promise<EpgDatabase>;
    nowMs?: () => number;
    logger?: EpgReadLogger;
    loggerLabel?: string;
    /** Batch and window keys are resolved by the host before the read. */
    resolveMapping?: (db: EpgDatabase, key: string) => Promise<string | null>;
}

export interface EpgProgramSelectRow {
    id: number;
    channelId: string;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    iconUrl: string | null;
    rating: string | null;
    episodeNum: string | null;
}

/**
 * Max channel keys per candidate-lookup query. The query binds each key up to
 * four times (raw id / raw displayName / LOWER(id) / LOWER(displayName)), so we
 * chunk to stay well under SQLite's `SQLITE_LIMIT_VARIABLE_NUMBER` (32766) even
 * for very large playlists — at 500 that's ~2k bound parameters per statement.
 */
export const CHANNEL_LOOKUP_CHUNK_SIZE = 500;
