import {
    type ExternalPlayerNavigationEvent,
    type PlayerContentInfo,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    getOpenCollectionDetailItemState,
    getOpenStalkerItemState,
} from '@iptvnator/portal/shared/util';
import {
    type SeriesNavigationContext,
    type SeriesNeighborAvailability,
} from '@iptvnator/ui/playback/mini-player';

export type Origin = Pick<SeriesNavigationContext, 'returnUrl' | 'returnState'>;
export type NavigationRequest = Omit<
    ExternalPlayerNavigationEvent,
    'playlistEntryId'
>;

export type Owner = {
    launchId: string;
    context: SeriesNavigationContext;
    requireScope: () => void;
    lockVersion: number;
    sourceEpoch: number;
    sourceStamp: Promise<string | null>;
    open: (next: ResolvedPortalPlayback, origin: Origin) => Promise<unknown>;
    abort: AbortController;
    sessionId?: string;
    advancing: boolean;
    ended: boolean;
    autoplayCancelled: boolean;
    availabilityRequested: boolean;
    availability?: SeriesNeighborAvailability;
    stateKey?: string;
};

export function sameSeries(
    left?: PlayerContentInfo,
    right?: PlayerContentInfo
): boolean {
    if (
        !left ||
        !right ||
        left.contentType !== 'episode' ||
        right.contentType !== 'episode' ||
        left.playlistId !== right.playlistId
    )
        return false;
    const a = left.activityIdentity;
    const b = right.activityIdentity;
    if (
        (a?.provider === 'stalker' && a.kind === 'episode') ||
        (b?.provider === 'stalker' && b.kind === 'episode')
    )
        return (
            a?.provider === 'stalker' &&
            a.kind === 'episode' &&
            b?.provider === 'stalker' &&
            b.kind === 'episode' &&
            a.seriesId === b.seriesId
        );
    return (
        !!left.seriesXtreamId && left.seriesXtreamId === right.seriesXtreamId
    );
}

export function sameLaunchEpisode(
    left?: PlayerContentInfo,
    right?: PlayerContentInfo
): boolean {
    return (
        (left?.personalScope ?? 'shared') ===
            (right?.personalScope ?? 'shared') && sameEpisode(left, right)
    );
}

export function sameEpisode(
    left?: PlayerContentInfo,
    right?: PlayerContentInfo
): boolean {
    if (!left || !right || !sameSeries(left, right)) return false;
    const a = left.activityIdentity;
    const b = right.activityIdentity;
    if (
        a?.provider === 'stalker' &&
        a.kind === 'episode' &&
        b?.provider === 'stalker' &&
        b.kind === 'episode'
    ) {
        return (
            a.mode === b.mode &&
            a.id === b.id &&
            a.seasonKey === b.seasonKey &&
            a.episodeNumber === b.episodeNumber
        );
    }
    return (
        left.contentXtreamId === right.contentXtreamId &&
        left.seasonNumber === right.seasonNumber &&
        left.episodeNumber === right.episodeNumber
    );
}

/** Only trusted page context that identifies this exact series may navigate. */
export function exactSeriesOrigin(
    origin: Origin,
    info?: PlayerContentInfo
): boolean {
    if (!info || info.contentType !== 'episode') return false;
    const saved = getOpenCollectionDetailItemState(origin.returnState)?.item;
    if (saved) {
        if (saved.playlistId !== info.playlistId) return false;
        if (saved.sourceType === 'xtream')
            return (
                !!info.seriesXtreamId && saved.xtreamId === info.seriesXtreamId
            );
        const identity = info.activityIdentity;
        return (
            identity?.provider === 'stalker' &&
            identity.kind === 'episode' &&
            String(saved.stalkerId) === identity.seriesId
        );
    }
    const xtream =
        /^\/workspace\/xtreams\/([^/]+)\/series\/\d+\/(\d+)(?:[/?#]|$)/.exec(
            origin.returnUrl
        );
    if (!xtream) {
        const identity = info.activityIdentity;
        const stalker =
            /^\/workspace\/stalker\/([^/]+)\/(?:series|vod)(?:[/?#]|$)/.exec(
                origin.returnUrl
            );
        const row = getOpenStalkerItemState(origin.returnState);
        return (
            stalker?.[1] === info.playlistId &&
            identity?.provider === 'stalker' &&
            identity.kind === 'episode' &&
            row != null &&
            String(row['id']) === identity.seriesId
        );
    }
    return (
        xtream[1] === info.playlistId &&
        Number(xtream[2]) === info.seriesXtreamId
    );
}
