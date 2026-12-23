import {
    closeWorkerDatabase,
    flushWorkerSqlStatementCount,
    getWorkerDatabase,
    getWorkerSqlite,
    isEpgSearchWorker,
} from './database.worker-connection';
import { readAcrossGuideMove } from '../database/epg-read-consistency';
import { startContentTitleFtsBuild } from './content-title-fts-build';
import {
    executeM3uDocumentOperation,
    isM3uDocumentOperation,
} from './database-worker-m3u-document';
import { setM3uSearchIndexWorkListener } from '../database/operations/m3u-search-index-signal';
import { createM3uSearchIndexBuildScheduler } from './m3u-search-index-build';
import { parentPort, workerData } from 'worker_threads';
import type {
    DbOperationEvent,
    DbWorkerIncomingMessage,
    DbWorkerMessage,
    DbWorkerRequestMessage,
} from './database-worker.types';
import { EPG_READ_WORKER_OPERATIONS } from './database-worker.types';
import { setParentalLockActive } from '../database/parental-lock-state';
import {
    compactDatabase,
    getDatabaseStorageUsage,
} from '../database/operations/storage-usage.operations';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import {
    armWorkerPerformanceCapture,
    executeWithWorkerPerformanceCapture,
    registerDatabaseWorkerPerformanceCapture,
    releaseDatabaseWorkerPerformanceCapture,
    stampWorkerPerformanceResponsePostedEpoch,
    startWorkerPerformanceCapture,
    type WorkerPerformanceCapture,
} from './worker-performance-capture';
import {
    handleDatabaseWorkerPostGcHeapRequest,
    isDatabaseWorkerPostGcHeapRequest,
} from './database-worker-post-gc-heap';
import { publishDatabaseWorkerCancelReceipt } from './database-worker-cancel-receipt';
import {
    createProgressEventThrottle,
    type ProgressEventThrottle,
} from './operation-progress-throttle';
import { executeWorkerOperation } from './database-worker-operations';
import type {
    ActiveOperationState,
    OperationController,
} from './database-worker-operation-context';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('DB Worker');
// Seeded by the main process so a (re)started worker is locked before its
// first read; DB_SET_PARENTAL_LOCK_STATE updates it afterwards.
setParentalLockActive(
    (workerData as { parentalLockActive?: unknown } | undefined)
        ?.parentalLockActive === true
);
const batchDelayMs = Number.parseInt(
    process.env['IPTVNATOR_DB_WORKER_BATCH_DELAY_MS'] ?? '0',
    10
);
/**
 * Shortest gap between two progress events of one operation. Phase starts,
 * phase completions and terminal events are never held back; see
 * `operation-progress-throttle.ts`.
 */
const progressEventMinIntervalMs = 100;

type PreRegisteredActiveOperation = {
    operationId: string;
    state: ActiveOperationState;
};

const activeOperations = new Map<string, ActiveOperationState>();
const activePerformanceCaptures = new Set<WorkerPerformanceCapture>();

if (!parentPort) {
    throw new Error('Database worker must be started with a parent port');
}

function createAbortError(message: string): Error {
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function serializeError(error: unknown) {
    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            stack: error.stack,
        };
    }

    return {
        message: String(error),
    };
}

function postMessage(message: DbWorkerMessage): void {
    flushWorkerSqlStatementCount();
    parentPort?.postMessage(message);
}

function postEvent(requestId: string, event: DbOperationEvent): void {
    postMessage({
        type: 'event',
        requestId,
        event,
    });
}

async function pauseBetweenBatches(): Promise<void> {
    if (batchDelayMs <= 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return;
    }

    await new Promise((resolve) => setTimeout(resolve, batchDelayMs));
}

function createOperationController(
    config: {
        operationId?: string;
        operation: string;
        playlistId?: string;
        requestId: string;
        cancellable?: boolean;
    },
    preRegisteredState?: ActiveOperationState
): OperationController {
    const { operationId, operation, playlistId, requestId } = config;
    const cancellable = config.cancellable ?? true;
    const activeState =
        operationId && cancellable
            ? (preRegisteredState ?? { cancelled: false })
            : null;

    if (operationId && activeState) {
        activeOperations.set(operationId, activeState);
    }

    let lastEvent: Partial<DbOperationEvent> = {};
    const progressThrottle = createProgressEventThrottle({
        minIntervalMs: progressEventMinIntervalMs,
    });

    const send = (
        status: DbOperationEvent['status'],
        event: Partial<DbOperationEvent> = {}
    ): void => {
        const mergedEvent: DbOperationEvent = {
            operationId,
            operation,
            playlistId,
            status,
            phase: event.phase ?? lastEvent.phase,
            current: event.current ?? lastEvent.current,
            total: event.total ?? lastEvent.total,
            increment: event.increment,
            error: event.error,
        };

        lastEvent = {
            phase: mergedEvent.phase,
            current: mergedEvent.current,
            total: mergedEvent.total,
        };
        postEvent(requestId, mergedEvent);
    };

    const checkpoint = async (): Promise<void> => {
        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }

        await pauseBetweenBatches();

        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }
    };

    const sendProgress = (
        updates: ReturnType<ProgressEventThrottle['push']>
    ): void => {
        for (const update of updates) {
            send('progress', update);
        }
    };

    return {
        control: {
            checkpoint,
            onProgress: async (progress) => {
                sendProgress(progressThrottle.push(progress));
            },
        },
        emitStarted: (event) => {
            send('started', event);
        },
        emitCompleted: (event) => {
            sendProgress(progressThrottle.flush());
            send('completed', event);
        },
        emitCancelled: (event) => {
            sendProgress(progressThrottle.flush());
            send('cancelled', event);
        },
        emitError: (error, event) => {
            sendProgress(progressThrottle.flush());
            send('error', {
                ...event,
                error: error instanceof Error ? error.message : String(error),
            });
        },
        cleanup: () => {
            if (
                operationId &&
                activeOperations.get(operationId) === activeState
            ) {
                activeOperations.delete(operationId);
            }
        },
    };
}

async function executeTrackedOperation<TResult>(
    config: Parameters<typeof createOperationController>[0],
    handler: (controller: OperationController) => Promise<TResult>,
    preRegisteredState?: ActiveOperationState
): Promise<TResult> {
    const controller = createOperationController(config, preRegisteredState);

    try {
        return await handler(controller);
    } catch (error) {
        if (isAbortError(error)) {
            controller.emitCancelled();
        } else {
            controller.emitError(error);
        }
        throw error;
    } finally {
        controller.cleanup();
    }
}

function preRegisterCancellableOperation(
    message: DbWorkerRequestMessage
): PreRegisteredActiveOperation | null {
    switch (message.operation) {
        case 'DB_SAVE_CONTENT':
        case 'DB_DELETE_PLAYLIST':
        case 'DB_DELETE_XTREAM_CONTENT':
        case 'DB_RESTORE_XTREAM_USER_DATA':
            break;
        default:
            return null;
    }

    if (
        typeof message.payload !== 'object' ||
        message.payload === null ||
        Array.isArray(message.payload)
    ) {
        return null;
    }
    const operationId = (message.payload as Record<string, unknown>)[
        'operationId'
    ];
    if (typeof operationId !== 'string' || operationId.length === 0) {
        return null;
    }

    const state: ActiveOperationState = { cancelled: false };
    activeOperations.set(operationId, state);
    return { operationId, state };
}

function releasePreRegisteredOperation(
    operation: PreRegisteredActiveOperation | null
): void {
    if (
        operation &&
        activeOperations.get(operation.operationId) === operation.state
    ) {
        activeOperations.delete(operation.operationId);
    }
}

/** Disk usage and compaction work on the whole file, not on tables. */
const STORAGE_OPERATIONS: Partial<
    Record<
        DbWorkerRequestMessage['operation'],
        (
            sqlite: ReturnType<typeof getWorkerSqlite>,
            filePath: string
        ) => unknown
    >
> = {
    DB_GET_STORAGE_USAGE: getDatabaseStorageUsage,
    DB_COMPACT_DATABASE: compactDatabase,
};

async function executeWorkerRequest(
    message: DbWorkerRequestMessage,
    preRegisteredState?: ActiveOperationState,
    performanceCapture: WorkerPerformanceCapture | null = null
) {
    const storageOperation = STORAGE_OPERATIONS[message.operation];
    // The EPG search worker falls through to the wrong-worker guard.
    if (storageOperation && isEpgSearchWorker !== true) {
        await getWorkerDatabase();
        return storageOperation(getWorkerSqlite(), getIptvnatorDatabasePath());
    }
    const execute = () => executeRequest(message, preRegisteredState, performanceCapture);
    return isEpgSearchWorker
        ? readAcrossGuideMove(getWorkerDatabase, execute, true)
        : execute();
}

async function executeRequest(
    message: DbWorkerRequestMessage,
    preRegisteredState?: ActiveOperationState,
    performanceCapture: WorkerPerformanceCapture | null = null
) {
    const isEpgRead = EPG_READ_WORKER_OPERATIONS.has(message.operation);
    if (isEpgRead !== (isEpgSearchWorker === true)) {
        throw new Error('Operation sent to the wrong SQLite worker');
    }

    const db = await getWorkerDatabase();

    if (isM3uDocumentOperation(message.operation)) {
        return executeM3uDocumentOperation(
            db,
            message.operation,
            message.payload
        );
    }

    return executeWorkerOperation({
        db,
        message,
        preRegisteredState,
        performanceCapture,
        track: executeTrackedOperation,
    });
}

const m3uSearchIndexBuild = createM3uSearchIndexBuildScheduler({
    getSqlite: async () => {
        await getWorkerDatabase();
        return getWorkerSqlite();
    },
});
setM3uSearchIndexWorkListener(() => m3uSearchIndexBuild.schedule());

parentPort.on('message', async (message: DbWorkerIncomingMessage) => {
    if (isDatabaseWorkerPostGcHeapRequest(message)) {
        handleDatabaseWorkerPostGcHeapRequest(
            message,
            activePerformanceCaptures.size === 0
        );
        return;
    }

    if (message.type === 'parental-lock') {
        setParentalLockActive(message.active === true);
        return;
    }

    if (message.type === 'content-title-fts-build') {
        void startContentTitleFtsBuild({
            getSqlite: async () => {
                await getWorkerDatabase();
                return getWorkerSqlite();
            },
        });
        return;
    }

    if (message.type === 'close') {
        // The 'exit' hook below closes SQLite.
        process.exit(0);
    }

    if (message.type === 'cancel') {
        const activeOperation = activeOperations.get(message.operationId);
        if (activeOperation) {
            activeOperation.cancelled = true;
            if (activeOperation.performanceRequestId !== undefined) {
                publishDatabaseWorkerCancelReceipt(
                    message.operationId,
                    activeOperation.performanceRequestId,
                    postMessage
                );
            }
        }
        return;
    }

    const preRegisteredOperation = preRegisterCancellableOperation(message);
    let performanceCapture: WorkerPerformanceCapture | null = null;
    const execution = await (async () => {
        try {
            performanceCapture = startWorkerPerformanceCapture({
                requestId: message.requestId,
            });
            if (performanceCapture && preRegisteredOperation) {
                preRegisteredOperation.state.performanceRequestId =
                    message.requestId;
            }
            registerDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            await armWorkerPerformanceCapture(performanceCapture);
            return await executeWithWorkerPerformanceCapture(
                performanceCapture,
                () =>
                    executeWorkerRequest(
                        message,
                        preRegisteredOperation?.state,
                        performanceCapture
                    )
            );
        } finally {
            releaseDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            releasePreRegisteredOperation(preRegisteredOperation);
        }
    })();

    if (execution.success) {
        postMessage({
            type: 'response',
            requestId: message.requestId,
            success: true,
            result: execution.result,
            performance: stampWorkerPerformanceResponsePostedEpoch(
                performanceCapture,
                execution.performance
            ),
        });
    } else {
        logger.error(`Error handling ${message.operation}:`, execution.error);
        postMessage({
            type: 'response',
            requestId: message.requestId,
            success: false,
            error: serializeError(execution.error),
            performance: stampWorkerPerformanceResponsePostedEpoch(
                performanceCapture,
                execution.performance
            ),
        });
    }
});

process.on('exit', () => {
    closeWorkerDatabase();
});

postMessage({ type: 'ready' });
