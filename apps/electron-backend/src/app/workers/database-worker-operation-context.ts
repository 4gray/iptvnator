/**
 * Types shared by the database worker and its operation tables: what one
 * handler receives and how a tracked (progress, cancellable) operation runs.
 */
import type { getWorkerDatabase } from './database.worker-connection';
import type {
    DbOperationEvent,
    DbWorkerRequestMessage,
} from './database-worker.types';
import type { WorkerPerformanceCapture } from './worker-performance-capture';

export type ActiveOperationState = {
    cancelled: boolean;
    performanceRequestId?: string;
};

export type OperationController = {
    control: {
        checkpoint: () => Promise<void>;
        onProgress: (progress: {
            phase: string;
            current?: number;
            total?: number;
            increment?: number;
        }) => Promise<void>;
    };
    emitStarted: (event: Partial<DbOperationEvent> & { phase: string }) => void;
    emitCompleted: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitCancelled: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitError: (
        error: unknown,
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    cleanup: () => void;
};

type TrackOperation = <TResult>(
    config: {
        operationId?: string;
        operation: string;
        playlistId?: string;
        requestId: string;
        cancellable?: boolean;
    },
    handler: (controller: OperationController) => Promise<TResult>,
    preRegisteredState?: ActiveOperationState
) => Promise<TResult>;

export interface WorkerOperationContext {
    db: Awaited<ReturnType<typeof getWorkerDatabase>>;
    message: DbWorkerRequestMessage;
    preRegisteredState?: ActiveOperationState;
    performanceCapture: WorkerPerformanceCapture | null;
    /** The worker's tracked-operation runner: progress, cancellation, errors. */
    track: TrackOperation;
}

type WorkerOperationHandler = (
    context: WorkerOperationContext
) => unknown;

export type WorkerOperationTable = Partial<
    Record<DbWorkerRequestMessage['operation'], WorkerOperationHandler>
>;
