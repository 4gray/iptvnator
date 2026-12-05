import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

export type AndroidPlaybackResult = {
    readonly positionMs: number;
    readonly durationMs: number;
    readonly playedMs: number;
    readonly savedAt?: number;
    readonly started?: boolean;
    readonly ended?: boolean;
    readonly failed?: boolean;
};

export function hasValidAndroidPosition(data: AndroidPlaybackResult): boolean {
    return (
        Number.isSafeInteger(data.positionMs) &&
        Number.isSafeInteger(data.durationMs) &&
        data.positionMs >= 0 &&
        (data.durationMs === 0 || data.durationMs >= data.positionMs)
    );
}

export function androidPlayedSeconds(data: AndroidPlaybackResult): number {
    return Number.isSafeInteger(data.playedMs)
        ? Math.max(0, data.playedMs) / 1000
        : 0;
}

export function androidPositionUpdate(
    data: AndroidPlaybackResult
): PlayerTimeUpdate {
    const savedAt = data.savedAt;
    const validTimestamp =
        savedAt &&
        Number.isSafeInteger(savedAt) &&
        savedAt > 0 &&
        savedAt <= 8_640_000_000_000_000;
    return {
        currentTime: data.positionMs / 1000,
        duration: data.durationMs / 1000,
        playing: false,
        checkpoint: true,
        ...(validTimestamp && {
            nativeCheckpointAt: new Date(savedAt).toISOString(),
        }),
    };
}
