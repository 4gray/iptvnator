import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

export interface AndroidPlaybackOwner {
    readonly owner: string;
    readonly profile: string;
    readonly personalScope?: PersonalScope;
    readonly token: symbol;
}

export function ownsAndroidPlayback(
    attempt: AndroidPlaybackOwner,
    current: AndroidPlaybackOwner
): boolean {
    return (
        attempt.token === current.token &&
        attempt.owner === current.owner &&
        attempt.profile === current.profile &&
        (attempt.personalScope ?? 'shared') ===
            (current.personalScope ?? 'shared')
    );
}

export interface AndroidPlaybackSession extends AndroidPlaybackOwner {
    readonly id: string;
    readonly pending: boolean;
    readonly refresh?: 'native' | 'web';
    readonly linkFailed?: boolean;
    readonly fresh?: boolean;
    readonly live: boolean;
    readonly volume: number;
    readonly audibleVolume: number;
    readonly fromRecovery: boolean;
    readonly unavailable?: boolean;
    readonly failed?: boolean;
    readonly started?: boolean;
}

type AndroidPlaybackResult = {
    readonly positionMs: number;
    readonly durationMs: number;
    readonly playedMs: number;
    readonly savedAt?: number;
    readonly started?: boolean;
    readonly ended?: boolean;
    readonly failed?: boolean;
};

function readAndroidPlaybackResult(
    event: Event,
    session: AndroidPlaybackSession
): AndroidPlaybackResult | null | undefined {
    if (
        event instanceof CustomEvent &&
        session.pending &&
        session.refresh !== 'web' &&
        event.detail?.id === session.id
    ) {
        return event.detail.result ?? null;
    }
    return undefined;
}

export function hasValidAndroidPosition(data: AndroidPlaybackResult): boolean {
    return (
        Number.isSafeInteger(data.positionMs) &&
        Number.isSafeInteger(data.durationMs) &&
        data.positionMs >= 0 &&
        (data.durationMs === 0 || data.durationMs >= data.positionMs)
    );
}

function androidPlayedSeconds(data: AndroidPlaybackResult): number {
    return Number.isSafeInteger(data.playedMs)
        ? Math.max(0, data.playedMs) / 1000
        : 0;
}

export function androidPositionUpdate(data: AndroidPlaybackResult): PlayerTimeUpdate {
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

function emitAndroidPlaybackUpdates(
    data: AndroidPlaybackResult,
    session: Pick<AndroidPlaybackSession, 'fromRecovery' | 'live' | 'started'>,
    events: {
        isCurrent: () => boolean;
        onStarted: (playedSeconds: number, confirm: boolean) => void;
        onPosition: (position: PlayerTimeUpdate, replayTime: number) => void;
        onEnded: () => void;
    }
): void {
    if (hasValidAndroidPosition(data)) {
        if (session.started)
            events.onStarted(
                androidPlayedSeconds(data),
                !session.fromRecovery && !session.live && !data.failed
            );
        if (!events.isCurrent()) return;
        if (data.durationMs > 0 || data.positionMs > 0) {
            const position = androidPositionUpdate(data);
            events.onPosition(position, data.ended ? 0 : position.currentTime);
        }
    }
    if ((session.live || data.ended === true) && events.isCurrent()) {
        events.onEnded();
    }
}

/** Parse, settle and emit one native result while retaining its current launch owner. */
export type AndroidPlaybackEvents = Omit<
    Parameters<typeof emitAndroidPlaybackUpdates>[2],
    'isCurrent'
>;

export function createAndroidPlaybackResultListener(
    current: () => AndroidPlaybackSession | null,
    update: (session: AndroidPlaybackSession) => void,
    unavailable: () => void,
    events: AndroidPlaybackEvents
): (event: Event) => void {
    return (event) => {
        const session = current();
        if (!session) return;
        const data = readAndroidPlaybackResult(event, session);
        if (data === undefined) return;
        if (!data) {
            unavailable();
            return;
        }
        const settled = {
            ...session,
            pending: false,
            failed: data.failed,
            started:
                hasValidAndroidPosition(data) &&
                (data.started === true || androidPlayedSeconds(data) > 0),
        };
        update(settled);
        emitAndroidPlaybackUpdates(data, settled, {
            ...events,
            isCurrent: () => current()?.id === session.id,
        });
    };
}
