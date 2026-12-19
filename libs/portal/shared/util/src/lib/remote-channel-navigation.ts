import {
    ElectronBridgeRemoteControlCommand,
    ElectronBridgeRemoteControlStatus,
} from '@iptvnator/shared/interfaces';

export type RemoteChannelDirection = 'up' | 'down';

/**
 * The status snapshot every live surface publishes when it stops owning
 * playback (destroy, or nothing selected). The main process treats a
 * non-live update as authoritative, so this exact shape clears stale
 * now-playing data on the remote. One shared constant — the docs specify
 * this shape as "the reset snapshot", and hand-copied literals would fork
 * that contract silently.
 */
export const REMOTE_CONTROL_RESET_STATUS: ElectronBridgeRemoteControlStatus =
    Object.freeze({
        portal: 'unknown',
        isLiveView: false,
        supportsVolume: false,
    });

/** The remote-control part of the Electron bridge a live surface uses. */
export interface RemoteControlBridge {
    onChannelChange?: (
        callback: (data: {
            direction: RemoteChannelDirection;
            steps?: number;
        }) => void
    ) => () => void;
    onRemoteControlCommand?: (
        callback: (data: ElectronBridgeRemoteControlCommand) => void
    ) => () => void;
    updateRemoteControlStatus?: (
        status: ElectronBridgeRemoteControlStatus
    ) => void;
}

/**
 * Subscribes a live surface to the remote's channel up/down and commands.
 * The returned disconnect unsubscribes both and publishes the reset
 * snapshot: leaving the live view would otherwise keep the last channel
 * advertised as live on the remote forever. A missing bridge (browser,
 * no remote support) connects nothing and disconnects as a no-op.
 */
export function connectRemoteControl(
    bridge: RemoteControlBridge | undefined,
    handlers: {
        channelChange(direction: RemoteChannelDirection, steps?: number): void;
        command(command: ElectronBridgeRemoteControlCommand): void;
    }
): () => void {
    const offChannelChange = bridge?.onChannelChange?.(({ direction, steps }) =>
        steps === undefined
            ? handlers.channelChange(direction)
            : handlers.channelChange(direction, steps)
    );
    const offCommand = bridge?.onRemoteControlCommand?.((command) =>
        handlers.command(command)
    );
    return () => {
        if (typeof offChannelChange === 'function') offChannelChange();
        if (typeof offCommand === 'function') offCommand();
        bridge?.updateRemoteControlStatus?.(REMOTE_CONTROL_RESET_STATUS);
    };
}

/**
 * Returns the adjacent item in the list for remote channel navigation.
 * Uses wraparound when reaching the start or end of the list, also when
 * several `steps` are taken at once.
 */
export function getAdjacentChannelItem<T>(
    items: T[],
    activeId: string | number | null | undefined,
    direction: RemoteChannelDirection,
    getId: (item: T) => string | number | null | undefined,
    steps = 1
): T | null {
    if (!Array.isArray(items) || items.length === 0 || activeId == null) {
        return null;
    }

    const activeIdAsString = String(activeId);
    const currentIndex = items.findIndex((item) => {
        const itemId = getId(item);
        return itemId != null && String(itemId) === activeIdAsString;
    });

    if (currentIndex === -1) {
        return null;
    }

    const length = items.length;
    const offset = direction === 'up' ? -steps : steps;
    const nextIndex = (((currentIndex + offset) % length) + length) % length;

    return items[nextIndex] ?? null;
}

/**
 * Returns the Nth item in a list (1-based index), or null if out of range.
 */
export function getChannelItemByNumber<T>(
    items: T[],
    channelNumber: number
): T | null {
    if (
        !Array.isArray(items) ||
        items.length === 0 ||
        !Number.isFinite(channelNumber)
    ) {
        return null;
    }

    const index = Math.floor(channelNumber) - 1;
    if (index < 0 || index >= items.length) {
        return null;
    }

    return items[index] ?? null;
}
