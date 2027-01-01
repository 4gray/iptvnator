import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
    ELECTRON_BRIDGE_INVOKE_CHANNELS,
    type ElectronBridgeInvokeArgs,
    type ElectronBridgeInvokeMethod,
    type ElectronBridgeInvokeResult,
} from '@iptvnator/shared/interfaces';

type BridgeInvokeHandler<M extends ElectronBridgeInvokeMethod> = (
    event: IpcMainInvokeEvent,
    ...args: ElectronBridgeInvokeArgs<M>
) => ElectronBridgeInvokeResult<M> | Promise<ElectronBridgeInvokeResult<M>>;

/**
 * Registers the main-process handler of an invoke-forwarded bridge method.
 * The channel comes from `ELECTRON_BRIDGE_INVOKE_CHANNELS` and the handler's
 * arguments and result from `ElectronBridgeApi`, so the renderer contract
 * and its handler cannot drift apart. The payload still crosses a process
 * boundary: handlers keep validating untrusted input where they did before.
 */
export function handleBridgeInvoke<M extends ElectronBridgeInvokeMethod>(
    ipc: Pick<IpcMain, 'handle'>,
    method: M,
    handler: BridgeInvokeHandler<M>
): void {
    ipc.handle(
        ELECTRON_BRIDGE_INVOKE_CHANNELS[method],
        handler as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
    );
}
