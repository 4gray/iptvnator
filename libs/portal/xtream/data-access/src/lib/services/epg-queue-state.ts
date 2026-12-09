import type { EpgItem } from '@iptvnator/shared/interfaces';

export function isEpgFailureCoolingDown(
    timestamps: Map<number, number>,
    streamId: number,
    now: number,
    cooldownMs: number
): boolean {
    const timestamp = timestamps.get(streamId);
    if (timestamp == null) return false;
    if (now - timestamp > cooldownMs) {
        timestamps.delete(streamId);
        return false;
    }
    return true;
}

export function pruneEpgQueueEphemeralMaps(args: {
    visibleIds: Set<number>;
    inFlightIds: Set<number>;
    cacheHasData: (streamId: number) => boolean;
    channelByStreamId: Map<number, string>;
    previewByStreamId: Map<number, EpgItem>;
}): void {
    for (const id of [...args.channelByStreamId.keys()]) {
        if (!args.visibleIds.has(id) && !args.cacheHasData(id)) {
            args.channelByStreamId.delete(id);
            args.previewByStreamId.delete(id);
        }
    }
    for (const id of [...args.previewByStreamId.keys()]) {
        // A visible name-only preview remains useful while the provider request
        // is pending, including when a merged enqueue omits its metadata row.
        if (
            !args.channelByStreamId.has(id) &&
            !args.visibleIds.has(id) &&
            !args.inFlightIds.has(id)
        ) {
            args.previewByStreamId.delete(id);
        }
    }
}

export function adoptEpgQueueOwner(args: {
    currentOwner: string | null;
    nextOwner: string;
    cachedIds: Iterable<number>;
    inFlightIds: Set<number>;
    invalidate: (streamId: number) => void;
    clearQueue: () => void;
    clearVisible: () => void;
    failureTimestamps: Map<number, number>;
    channelByStreamId: Map<number, string>;
    previewByStreamId: Map<number, EpgItem>;
}): string {
    if (args.currentOwner === args.nextOwner) return args.currentOwner;
    if (args.currentOwner !== null) {
        args.clearQueue();
        args.clearVisible();
        for (const id of new Set([...args.cachedIds, ...args.inFlightIds])) {
            args.invalidate(id);
        }
        args.failureTimestamps.clear();
        args.channelByStreamId.clear();
        args.previewByStreamId.clear();
    }
    return args.nextOwner;
}
