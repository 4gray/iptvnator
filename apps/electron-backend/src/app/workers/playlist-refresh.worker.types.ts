import type {
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
} from '@iptvnator/shared/interfaces';
import type { WorkerPerformanceCaptureResult } from './worker-performance-capture';

interface PlaylistRefreshWorkerRequestMessage {
    type: 'request';
    payload: PlaylistRefreshPayload;
}

interface PlaylistRefreshWorkerCancelMessage {
    type: 'cancel';
    operationId: string;
}

interface PlaylistRefreshWorkerReadyMessage {
    type: 'ready';
}

interface PlaylistRefreshWorkerEventMessage {
    type: 'event';
    event: PlaylistRefreshEvent;
}

export interface PlaylistRefreshWorkerResponseMessage<TResult = unknown> {
    type: 'response';
    success: boolean;
    result?: TResult;
    error?: {
        name?: string;
        message: string;
        stack?: string;
    };
    performance?: WorkerPerformanceCaptureResult;
}

export type PlaylistRefreshWorkerIncomingMessage =
    | PlaylistRefreshWorkerRequestMessage
    | PlaylistRefreshWorkerCancelMessage;

export type PlaylistRefreshWorkerMessage<TResult = unknown> =
    | PlaylistRefreshWorkerReadyMessage
    | PlaylistRefreshWorkerEventMessage
    | PlaylistRefreshWorkerResponseMessage<TResult>;
