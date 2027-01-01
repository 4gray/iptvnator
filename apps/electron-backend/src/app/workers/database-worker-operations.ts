/**
 * The database worker's operation table: one handler per request operation,
 * split by domain. The worker's `executeRequest` only looks the operation up,
 * so adding an operation is one entry in the matching domain table.
 */
import { CATALOG_OPERATIONS } from './database-worker-catalog-operations';
import { LIBRARY_OPERATIONS } from './database-worker-library-operations';
import { STALKER_CATALOG_OPERATIONS } from './database-worker-stalker-catalog-operations';
import { PLAYLIST_OPERATIONS } from './database-worker-playlist-operations';
import type {
    WorkerOperationContext,
    WorkerOperationTable,
} from './database-worker-operation-context';

export const WORKER_OPERATIONS: WorkerOperationTable = {
    ...CATALOG_OPERATIONS,
    ...PLAYLIST_OPERATIONS,
    ...LIBRARY_OPERATIONS,
    ...STALKER_CATALOG_OPERATIONS,
};

/** Runs the handler for `context.message.operation`; unknown operations resolve to `undefined`. */
export function executeWorkerOperation(
    context: WorkerOperationContext
): unknown {
    // Own keys only, so an operation named like an Object method stays unknown.
    const handler = Object.prototype.hasOwnProperty.call(
        WORKER_OPERATIONS,
        context.message.operation
    )
        ? WORKER_OPERATIONS[context.message.operation]
        : undefined;
    return handler?.(context);
}
