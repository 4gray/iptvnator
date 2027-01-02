import type {
    ExternalPlayerNavigationEvent,
    ExternalPlayerNavigationState,
    ExternalPlayerSession,
} from '@iptvnator/shared/interfaces';
import {
    externalPlayerSessions,
    sendExternalPlayerNavigation,
} from './external-player-runtime';

/** A renderer-selected MPV episode launch opts into navigation; live guide
 * launches and ordinary movies retain their existing observation rules. */
export function isMpvNavigationSession(
    session?: ExternalPlayerSession | null
): boolean {
    return (
        !!session &&
        session.player === 'mpv' &&
        !!session.launchId &&
        session.contentInfo?.contentType === 'episode' &&
        Number.isSafeInteger(session.contentInfo.contentXtreamId) &&
        session.contentInfo.contentXtreamId > 0 &&
        !!session.contentInfo.playlistId
    );
}

export function shouldObserveMpvMedia(session: ExternalPlayerSession): boolean {
    return (
        (!!session.launchId && !session.contentInfo) ||
        isMpvNavigationSession(session)
    );
}

export type NavigationRequest = (direction?: 'next' | 'previous') => boolean;
export type NavigationStateUpdate = (
    state: ExternalPlayerNavigationState
) => boolean;
const navigationRequests = new Map<
    string,
    {
        request: NavigationRequest;
        setState: NavigationStateUpdate;
    }
>();

export function bindMpvNavigation(
    sessionId: string,
    request: NavigationRequest,
    setState: NavigationStateUpdate
): () => void {
    const binding = { request, setState };
    navigationRequests.set(sessionId, binding);
    return () => {
        if (navigationRequests.get(sessionId) === binding)
            navigationRequests.delete(sessionId);
    };
}

export function requestExternalPlayerNext(
    sessionId: string,
    launchId: string
): boolean {
    return requestExternalPlayerNavigation(sessionId, launchId, 'next');
}

export function requestExternalPlayerPrevious(
    sessionId: string,
    launchId: string
): boolean {
    return requestExternalPlayerNavigation(sessionId, launchId, 'previous');
}

function requestExternalPlayerNavigation(
    sessionId: string,
    launchId: string,
    direction: 'next' | 'previous'
): boolean {
    return (
        ownedNavigationBinding(sessionId, launchId)?.request(direction) === true
    );
}

function ownedNavigationBinding(sessionId: string, launchId: string) {
    const current = externalPlayerSessions.getSession(sessionId);
    if (
        !isMpvNavigationSession(current) ||
        current?.launchId !== launchId ||
        externalPlayerSessions.getActiveSessionId() !== sessionId ||
        externalPlayerSessions.isCloseRequested(sessionId) ||
        current.mediaLoaded !== true ||
        current.playbackUnverified ||
        current.status === 'closed' ||
        current.status === 'error'
    )
        return undefined;
    return navigationRequests.get(sessionId);
}

function boundedEpisodeTitle(title?: string) {
    return title
        ?.slice(0, 160)
        .split('')
        .map((char) => {
            const code = char.charCodeAt(0);
            return code < 32 || code === 127 ? ' ' : char;
        })
        .join('');
}

export function setExternalPlayerNavigationState(
    sessionId: string,
    launchId: string,
    value: unknown
): boolean {
    if (!value || typeof value !== 'object') return false;
    const state = value as Partial<ExternalPlayerNavigationState>;
    if (
        typeof state.canPrevious !== 'boolean' ||
        typeof state.canNext !== 'boolean' ||
        typeof state.autoplay !== 'boolean' ||
        (state.nextTitle !== undefined && typeof state.nextTitle !== 'string')
    )
        return false;
    return (
        ownedNavigationBinding(sessionId, launchId)?.setState({
            canPrevious: state.canPrevious,
            canNext: state.canNext,
            autoplay: state.autoplay,
            nextTitle: state.canNext
                ? boundedEpisodeTitle(state.nextTitle)
                : undefined,
        }) === true
    );
}

export function publishMpvNavigation(
    sessionId: string,
    playlistEntryId: number,
    type: ExternalPlayerNavigationEvent['type']
): void {
    const current = externalPlayerSessions.getSession(sessionId);
    if (
        !current ||
        !current.launchId ||
        !isMpvNavigationSession(current) ||
        externalPlayerSessions.getActiveSessionId() !== sessionId ||
        externalPlayerSessions.isCloseRequested(sessionId) ||
        current.status === 'closed' ||
        current.status === 'error' ||
        current.mediaLoaded !== true ||
        current.playbackUnverified ||
        !Number.isSafeInteger(playlistEntryId) ||
        playlistEntryId <= 0
    )
        return;
    sendExternalPlayerNavigation({
        sessionId,
        launchId: current.launchId,
        playlistEntryId,
        type,
    });
}
