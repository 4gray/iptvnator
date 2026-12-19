import { ipcMain } from 'electron';
import { getDatabase } from '../../database/connection';
import { databaseWorkerClient } from '../../services/database-worker-client';
import type {
    DbOperationEvent,
    DbWorkerOperation,
} from '../../workers/database-worker.types';
import { createLogger } from '@iptvnator/shared/logging';
import type {
    ElectronBridgeInvokeArgs,
    ElectronBridgeInvokeMethod,
    ELECTRON_BRIDGE_INVOKE_CHANNELS,
    ElectronBridgeInvokeMethodOfChannel,
} from '@iptvnator/shared/interfaces';

const logger = createLogger('Database');

/**
 * Block until the main process has created and migrated the schema.
 *
 * The renderer is loaded BEFORE `initDatabase()` runs (deliberately — see
 * `main.ts`), and the worker opens the database file directly: it runs no
 * `CREATE TABLE` and no `ALTER TABLE`, and shares no promise with the main
 * process. So without this, a worker query issued during startup can reach
 * an upgraded install whose new columns do not exist yet, and SQLite rejects
 * it with "no such column" — the dashboard then renders an empty activity
 * list until the next reload.
 *
 * This is per-column-addition damage, not specific to any one migration, so
 * the wait belongs at the single choke point every worker request passes
 * through rather than in the queries that happen to read a new column.
 * `getDatabase()` resolves the shared init promise, so this costs one await
 * on the first request and nothing afterwards — the same lazy contract the
 * main-process handlers already rely on.
 */
async function awaitSchemaReady(): Promise<void> {
    await getDatabase();
}

export function forwardWorkerEvent(
    event: Electron.IpcMainInvokeEvent,
    workerEvent: DbOperationEvent
): void {
    if (event.sender.isDestroyed()) {
        return;
    }

    event.sender.send('DB_OPERATION_EVENT', workerEvent);
}

export function handleWorkerRequest<TArgs extends unknown[]>(
    channel: DbWorkerOperation,
    buildPayload: (...args: TArgs) => unknown,
    beforeRequest?: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => void
): void {
    ipcMain.handle(channel, async (event, ...args: TArgs) => {
        try {
            await awaitSchemaReady();
            beforeRequest?.(event, ...args);
            return await databaseWorkerClient.request(
                channel,
                buildPayload(...args)
            );
        } catch (error) {
            logger.error(`Error handling ${channel}:`, error);
            throw error;
        }
    });
}

/** Worker operations that an invoke-forwarded bridge method calls. */
type BridgeWorkerOperation = Extract<
    DbWorkerOperation,
    (typeof ELECTRON_BRIDGE_INVOKE_CHANNELS)[ElectronBridgeInvokeMethod]
>;

/**
 * `handleWorkerRequest` for an operation behind a bridge method: the payload
 * builder receives the renderer arguments typed from `ElectronBridgeApi`, so
 * a changed bridge signature fails to compile here.
 */
export function handleBridgeWorkerRequest<C extends BridgeWorkerOperation>(
    channel: C,
    buildPayload: (
        ...args: ElectronBridgeInvokeArgs<
            ElectronBridgeInvokeMethodOfChannel<C>
        >
    ) => unknown,
    beforeRequest?: (
        event: Electron.IpcMainInvokeEvent,
        ...args: ElectronBridgeInvokeArgs<
            ElectronBridgeInvokeMethodOfChannel<C>
        >
    ) => void
): void {
    handleWorkerRequest(channel, buildPayload, beforeRequest);
}

export async function requestWorkerWithEvents<TResult, TPayload>(
    event: Electron.IpcMainInvokeEvent,
    channel: DbWorkerOperation,
    payload: TPayload
): Promise<TResult> {
    await awaitSchemaReady();
    return databaseWorkerClient.request<TResult>(channel, payload, {
        onEvent: (workerEvent) => forwardWorkerEvent(event, workerEvent),
    });
}
