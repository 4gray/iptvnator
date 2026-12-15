/**
 * How long a database-worker statement waits for another connection's write
 * lock before failing with SQLITE_BUSY.
 *
 * An EPG import publishes a whole guide in one IMMEDIATE transaction
 * (`epg-import-staging.ts`), which holds the lock for several seconds per
 * few hundred thousand programmes. With the 5 s every connection used to
 * share, a favorite, playback position or catalog batch written meanwhile
 * was rejected. The writable worker waits on its own thread, so it can
 * afford to outlast a publication; the main-process connection keeps 5 s
 * because its wait would freeze the window.
 *
 * Kill switch: `IPTVNATOR_DISABLE_DB_WORKER_LONG_BUSY_TIMEOUT=1` restores
 * 5 s. Remove after 0.27.
 */
export const DB_WORKER_LONG_BUSY_TIMEOUT_DISABLE_ENV =
    'IPTVNATOR_DISABLE_DB_WORKER_LONG_BUSY_TIMEOUT';
export const DEFAULT_BUSY_TIMEOUT_MS = 5_000;
export const DB_WORKER_WRITE_BUSY_TIMEOUT_MS = 60_000;

export function resolveWorkerBusyTimeoutMs(
    readOnly: boolean,
    env: Record<string, string | undefined> = process.env
): number {
    // A WAL reader never waits for the writer; keep the shared default.
    if (readOnly) return DEFAULT_BUSY_TIMEOUT_MS;
    return env[DB_WORKER_LONG_BUSY_TIMEOUT_DISABLE_ENV]?.trim() === '1'
        ? DEFAULT_BUSY_TIMEOUT_MS
        : DB_WORKER_WRITE_BUSY_TIMEOUT_MS;
}
