/**
 * Starts the database worker thread while the renderer is still loading.
 *
 * The renderer's first database read used to create the worker, so that read
 * waited for the thread to start and evaluate its bundle on top of the query
 * itself. Started from the deferred bootstrap instead, the worker is ready,
 * or close to it, when the first read arrives. Nothing else changes: the
 * worker opens SQLite on its first request, and every request still waits
 * for the main-process schema first (`events/database/worker-events.utils.ts`).
 *
 * Call it after `bootstrapParentalLockEvents()`: the worker takes the
 * parental lock state of the moment it is created, and before that call the
 * state is still "unlocked" even when the lock is on.
 */

/** Kill switch: `1` starts the worker with the first request again. Remove in 0.29. */
export const DB_WORKER_PREWARM_DISABLE_ENV =
    'IPTVNATOR_DISABLE_DB_WORKER_PREWARM';

export interface PrewarmableWorkerClient {
    prewarm(): void;
}

/** Returns whether the worker was asked to start. */
export function prewarmDatabaseWorker(
    client: PrewarmableWorkerClient,
    env: NodeJS.ProcessEnv = process.env
): boolean {
    if (env[DB_WORKER_PREWARM_DISABLE_ENV]?.trim() === '1') {
        return false;
    }
    client.prewarm();
    return true;
}
