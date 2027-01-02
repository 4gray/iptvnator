import type {
    ExternalPlayerSession,
    ExternalPlayerNavigationState,
} from '@iptvnator/shared/interfaces';
import {
    externalPlayerSessions,
    sendExternalPlayerNavigation,
} from './external-player-runtime';
import {
    bindMpvNavigation,
    isMpvNavigationSession,
    publishMpvNavigation,
    requestExternalPlayerNext,
    requestExternalPlayerPrevious,
    setExternalPlayerNavigationState,
    shouldObserveMpvMedia,
} from './mpv-navigation-session';

jest.mock('./external-player-runtime', () => ({
    externalPlayerSessions: {
        getSession: jest.fn(),
        getActiveSessionId: jest.fn(),
        isCloseRequested: jest.fn(),
    },
    sendExternalPlayerNavigation: jest.fn(),
}));

const session: ExternalPlayerSession = {
    id: 'session',
    launchId: 'launch',
    player: 'mpv',
    status: 'playing',
    title: 'Synthetic episode',
    streamUrl: 'https://example.invalid/episode',
    startedAt: '',
    updatedAt: '',
    canClose: true,
    mediaLoaded: true,
    contentInfo: {
        contentType: 'episode',
        playlistId: 'source',
        contentXtreamId: 1,
    },
};

const hints: ExternalPlayerNavigationState = {
    canPrevious: false,
    canNext: true,
    autoplay: true,
    nextTitle: 'Synthetic next',
};

describe('MPV native navigation session authorization', () => {
    const current = jest.mocked(externalPlayerSessions.getSession);
    const active = jest.mocked(externalPlayerSessions.getActiveSessionId);
    const closing = jest.mocked(externalPlayerSessions.isCloseRequested);
    const publish = jest.mocked(sendExternalPlayerNavigation);
    const request = jest.fn(() => true);
    const update = jest.fn(() => true);
    let unbind: () => void;

    beforeEach(() => {
        jest.clearAllMocks();
        current.mockReturnValue(session);
        active.mockReturnValue(session.id);
        closing.mockReturnValue(false);
        request.mockReturnValue(true);
        update.mockReturnValue(true);
        unbind = bindMpvNavigation('session', request, update);
    });

    afterEach(() => unbind());

    it('admits only exact positive episode identifiers and keeps guide observation', () => {
        const variants: (ExternalPlayerSession | null)[] = [
            null,
            { ...session, player: 'vlc' },
            { ...session, launchId: undefined },
            { ...session, contentInfo: undefined },
            {
                ...session,
                contentInfo: { ...session.contentInfo!, contentType: 'vod' },
            },
            {
                ...session,
                contentInfo: { ...session.contentInfo!, contentXtreamId: 0 },
            },
            {
                ...session,
                contentInfo: { ...session.contentInfo!, contentXtreamId: 0.5 },
            },
            {
                ...session,
                contentInfo: { ...session.contentInfo!, playlistId: '' },
            },
        ];
        expect(isMpvNavigationSession(session)).toBe(true);
        for (const variant of variants)
            expect(isMpvNavigationSession(variant)).toBe(false);
        expect(
            shouldObserveMpvMedia({ ...session, contentInfo: undefined })
        ).toBe(true);
        expect(shouldObserveMpvMedia(session)).toBe(true);
        expect(shouldObserveMpvMedia({ ...session, player: 'vlc' })).toBe(
            false
        );
    });

    it('delivers navigation/state only to the currently bound active launch', () => {
        expect(requestExternalPlayerNext('session', 'launch')).toBe(true);
        expect(requestExternalPlayerPrevious('session', 'launch')).toBe(true);
        expect(request.mock.calls).toEqual([['next'], ['previous']]);
        expect(
            setExternalPlayerNavigationState('session', 'launch', hints)
        ).toBe(true);
        expect(update).toHaveBeenCalledWith(hints);
        publishMpvNavigation('session', 42, 'next-requested');
        expect(publish).toHaveBeenCalledWith({
            sessionId: 'session',
            launchId: 'launch',
            playlistEntryId: 42,
            type: 'next-requested',
        });

        request.mockReturnValue(false);
        update.mockReturnValue(false);
        expect(requestExternalPlayerNext('session', 'launch')).toBe(false);
        expect(
            setExternalPlayerNavigationState('session', 'launch', hints)
        ).toBe(false);
    });

    it('fences stale launches, replacement, close, pending and unverified media', () => {
        const variants: (ExternalPlayerSession | null)[] = [
            null,
            { ...session, launchId: 'wrong' },
            { ...session, player: 'vlc' },
            { ...session, mediaLoaded: false },
            { ...session, playbackUnverified: true },
            { ...session, status: 'error' },
            { ...session, status: 'closed' },
        ];
        for (const variant of variants) {
            current.mockReturnValue(variant);
            expect(requestExternalPlayerNext('session', 'launch')).toBe(false);
            expect(
                setExternalPlayerNavigationState('session', 'launch', hints)
            ).toBe(false);
        }
        current.mockReturnValue(session);
        closing.mockReturnValue(true);
        expect(requestExternalPlayerPrevious('session', 'launch')).toBe(false);
        publishMpvNavigation('session', 42, 'ended');
        closing.mockReturnValue(false);
        active.mockReturnValue('other');
        expect(requestExternalPlayerNext('session', 'launch')).toBe(false);
        publishMpvNavigation('session', 42, 'ended');
        expect(request).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
    });

    it('rejects malformed availability and bounds/sanitizes titles', () => {
        for (const value of [
            null,
            'invalid',
            { ...hints, canPrevious: 'no' },
            { ...hints, canNext: 1 },
            { ...hints, autoplay: null },
            { ...hints, nextTitle: {} },
        ]) {
            expect(
                setExternalPlayerNavigationState('session', 'launch', value)
            ).toBe(false);
        }
        expect(update).not.toHaveBeenCalled();
        const title = 'A\n\u007f' + 'x'.repeat(200);
        expect(
            setExternalPlayerNavigationState('session', 'launch', {
                ...hints,
                nextTitle: title,
            })
        ).toBe(true);
        expect(update).toHaveBeenLastCalledWith({
            ...hints,
            nextTitle: 'A  ' + 'x'.repeat(157),
        });
        expect(
            setExternalPlayerNavigationState('session', 'launch', {
                ...hints,
                canNext: false,
            })
        ).toBe(true);
        expect(update).toHaveBeenLastCalledWith({
            ...hints,
            canNext: false,
            nextTitle: undefined,
        });
    });

    it('does not emit invalid native playlist entry identifiers or unowned completions', () => {
        for (const entry of [0, -1, 0.5, Number.MAX_VALUE]) {
            publishMpvNavigation('session', entry, 'ended');
        }
        for (const value of [
            null,
            { ...session, launchId: undefined },
            { ...session, player: 'vlc' as const },
            { ...session, status: 'closed' as const },
            { ...session, status: 'error' as const },
            { ...session, mediaLoaded: false },
            { ...session, playbackUnverified: true },
        ]) {
            current.mockReturnValue(value);
            publishMpvNavigation('session', 42, 'ended');
        }
        expect(publish).not.toHaveBeenCalled();
    });

    it('old disposal cannot remove a replacement binding', () => {
        const replacement = jest.fn(() => true);
        const replacementUnbind = bindMpvNavigation(
            'session',
            replacement,
            update
        );
        try {
            unbind();
            expect(requestExternalPlayerNext('session', 'launch')).toBe(true);
            expect(replacement).toHaveBeenCalledWith('next');
            expect(request).not.toHaveBeenCalled();
        } finally {
            replacementUnbind();
        }
        expect(requestExternalPlayerNext('session', 'launch')).toBe(false);
    });
});
