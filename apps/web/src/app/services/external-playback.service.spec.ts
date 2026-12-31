import { ExternalPlayerSession } from '@iptvnator/shared/interfaces';
import { ExternalPlaybackService } from './external-playback.service';

describe('ExternalPlaybackService', () => {
    let listener: ((session: ExternalPlayerSession) => void) | undefined;
    let closeExternalPlayerSession: jest.Mock;
    let service: ExternalPlaybackService;

    const createSession = (
        overrides: Partial<ExternalPlayerSession> = {}
    ): ExternalPlayerSession => ({
        id: 'session-1',
        player: 'mpv',
        status: 'launching',
        title: 'Example',
        streamUrl: 'https://example.com/video.m3u8',
        contentInfo: {
            playlistId: 'playlist-1',
            contentXtreamId: 42,
            contentType: 'vod',
        },
        startedAt: '2026-03-07T10:00:00.000Z',
        updatedAt: '2026-03-07T10:00:00.000Z',
        canClose: true,
        ...overrides,
    });

    beforeEach(() => {
        listener = undefined;
        closeExternalPlayerSession = jest.fn().mockResolvedValue(null);

        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                onExternalPlayerSessionUpdate: jest.fn((callback) => {
                    listener = callback;
                    return () => undefined;
                }),
                closeExternalPlayerSession,
            },
        });

        service = new ExternalPlaybackService();
    });

    it('exposes Next only for the exact loaded app-owned episode and dispatches its session', () => {
        const request = jest.fn().mockResolvedValue(true);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                requestExternalPlayerNext: request,
                requestExternalPlayerPrevious: request,
            },
        });
        const episode = createSession({
            launchId: 'owner',
            status: 'playing',
            mediaLoaded: true,
            contentInfo: {
                playlistId: 'playlist-1',
                contentType: 'episode',
                contentXtreamId: 42,
                seriesXtreamId: 5,
            },
        });
        listener?.(episode);
        expect(service.canRequestNextEpisode()).toBe(false);
        service.setEpisodeNavigationOwner('owner');
        expect(service.canRequestNextEpisode()).toBe(false);
        expect(service.canRequestPreviousEpisode()).toBe(false);
        service.setEpisodeNavigationAvailability('stale', episode.id, {
            canNext: true,
            canPrevious: true,
        });
        expect(service.canRequestNextEpisode()).toBe(false);
        service.setEpisodeNavigationAvailability('owner', 'wrong-session', {
            canNext: true,
            canPrevious: true,
        });
        expect(service.canRequestNextEpisode()).toBe(false);
        service.setEpisodeNavigationAvailability('owner', episode.id, {
            canNext: true,
            canPrevious: false,
        });
        expect(service.canRequestNextEpisode()).toBe(true);
        expect(service.canRequestPreviousEpisode()).toBe(false);
        service.requestPreviousEpisode();
        expect(request).not.toHaveBeenCalled();
        service.setEpisodeNavigationAvailability('owner', episode.id, {
            canNext: true,
            canPrevious: true,
        });
        expect(service.canRequestNextEpisode()).toBe(true);
        expect(service.canRequestPreviousEpisode()).toBe(true);
        service.requestPreviousEpisode();
        expect(request).toHaveBeenCalledWith(episode.id, episode.launchId);
        service.requestNextEpisode();
        expect(request).toHaveBeenCalledWith(episode.id, episode.launchId);
        service.setEpisodeNavigationAvailability('owner', episode.id, {
            canNext: false,
            canPrevious: true,
        });
        expect(service.canRequestNextEpisode()).toBe(false);
        expect(service.canRequestPreviousEpisode()).toBe(true);
        service.setEpisodeNavigationBusy('owner', true);
        service.requestNextEpisode();
        expect(request).toHaveBeenCalledTimes(2);
        service.requestPreviousEpisode();
        expect(request).toHaveBeenCalledTimes(2);
        service.setEpisodeNavigationOwner(null);
        expect(service.canRequestNextEpisode()).toBe(false);
    });

    it('tracks the latest launch and hides dismissed sessions until the next launch', () => {
        const first = createSession();
        listener?.(first);

        expect(service.activeSession()).toEqual(first);
        expect(service.visibleSession()).toEqual(first);

        service.dismissActiveSession();
        expect(service.visibleSession()).toBeNull();

        const next = createSession({
            id: 'session-2',
            title: 'Another Example',
        });
        listener?.(next);

        expect(service.visibleSession()).toEqual(next);
    });

    it('restores a dismissed dock only for its exact active session', () => {
        const current = createSession({ status: 'error' });
        listener?.(current);
        service.dismissActiveSession();
        service.restoreDismissedSession('synthetic-other');
        expect(service.visibleSession()).toBeNull();
        service.restoreDismissedSession(current.id);
        expect(service.visibleSession()).toEqual(current);
    });

    it('restores Stop for a survivor only while the cancelled switch owns the dock', () => {
        const survivor = createSession({
            id: 'synthetic-survivor',
            status: 'opened',
        });
        const cancelled = createSession({
            id: 'synthetic-cancelled',
            launchOrder: 2,
        });
        listener?.(survivor);
        listener?.(cancelled);
        listener?.({ ...cancelled, status: 'closed', canClose: false });
        service.restoreDisplacedSession(survivor, cancelled.id);
        expect(service.visibleSession()).toMatchObject({
            id: survivor.id,
            canClose: true,
        });

        const newer = createSession({ id: 'synthetic-newer', launchOrder: 3 });
        listener?.(newer);
        service.restoreDisplacedSession(survivor, cancelled.id);
        expect(service.visibleSession()).toBe(newer);
    });

    it('keeps the newest launch when an older launch republishes as launching', () => {
        const older = createSession({
            id: 'session-older',
            startedAt: '2026-03-07T10:00:00.000Z',
        });
        const newer = createSession({
            id: 'session-newer',
            title: 'Newer Example',
            startedAt: '2026-03-07T10:00:01.000Z',
        });
        listener?.(older);
        listener?.(newer);

        // The older launch is still settling and republishes itself.
        listener?.({
            ...older,
            canClose: true,
            updatedAt: '2026-03-07T10:00:02.000Z',
        });

        expect(service.activeSession()?.id).toBe('session-newer');
    });

    it('orders launches made in the same millisecond by launch order', () => {
        const older = createSession({ id: 'session-older', launchOrder: 1 });
        const newer = createSession({
            id: 'session-newer',
            title: 'Newer Example',
            launchOrder: 2,
        });
        listener?.(older);
        listener?.(newer);

        // Same startedAt: only the launch order tells the two apart.
        listener?.({
            ...older,
            canClose: true,
            updatedAt: '2026-03-07T10:00:02.000Z',
        });

        expect(service.activeSession()?.id).toBe('session-newer');
    });

    it('matches only active non-error sessions to content info', () => {
        const playing = createSession({
            status: 'playing',
            updatedAt: '2026-03-07T10:00:05.000Z',
        });
        listener?.(playing);

        expect(
            service.findMatchingSession({
                playlistId: 'playlist-1',
                contentXtreamId: 42,
                contentType: 'vod',
            })
        ).toEqual(playing);

        listener?.(
            createSession({
                status: 'error',
                error: 'Launch failed',
                updatedAt: '2026-03-07T10:00:06.000Z',
            })
        );

        expect(
            service.findMatchingSession({
                playlistId: 'playlist-1',
                contentXtreamId: 42,
                contentType: 'vod',
            })
        ).toBeNull();
        expect(service.visibleSession()).toEqual(
            expect.objectContaining({ status: 'error' })
        );
    });

    it('announces explicit Stop before requesting native teardown', async () => {
        const session = createSession({ status: 'opened' });
        listener?.(session);
        const stopped = jest.fn(() => {
            expect(closeExternalPlayerSession).not.toHaveBeenCalled();
            expect(service.pendingStop(session.id)).toBeDefined();
        });
        service.stopRequested.subscribe(stopped);

        closeExternalPlayerSession.mockResolvedValue(
            createSession({
                ...session,
                status: 'closed',
                canClose: false,
                updatedAt: '2026-03-07T10:00:10.000Z',
            })
        );

        const stopping = service.closeActiveSession();
        expect(service.pendingStop(session.id)).toBeDefined();
        await stopping;
        expect(service.pendingStop(session.id)).toBeUndefined();

        expect(stopped).toHaveBeenCalledWith(session.id);
        expect(closeExternalPlayerSession).toHaveBeenCalledWith(session.id);
        expect(service.visibleSession()).toBeNull();
    });

    it('can close a specific session directly', async () => {
        const session = createSession({ id: 'session-2', status: 'playing' });
        const stopped = jest.fn();
        service.stopRequested.subscribe(stopped);

        closeExternalPlayerSession.mockResolvedValue(
            createSession({
                ...session,
                status: 'closed',
                canClose: false,
                updatedAt: '2026-03-07T10:00:12.000Z',
            })
        );

        await service.closeSession(session);

        expect(closeExternalPlayerSession).toHaveBeenCalledWith('session-2');
        expect(stopped).not.toHaveBeenCalled();
    });

    it('hides closed sessions but keeps errors visible until dismissed', () => {
        listener?.(createSession({ status: 'closed', canClose: false }));
        expect(service.visibleSession()).toBeNull();

        const failed = createSession({
            id: 'session-3',
            status: 'error',
            error: 'Launch failed',
            canClose: false,
        });
        listener?.(createSession({ id: failed.id }));
        listener?.(failed);

        expect(service.visibleSession()).toEqual(failed);

        service.dismissActiveSession();
        expect(service.visibleSession()).toBeNull();
    });

    it('adopts an exactly correlated restored session after replacement teardown fails', () => {
        const previous = createSession({
            id: 'session-previous',
            status: 'opened',
            title: 'Previous stream',
        });
        const replacement = createSession({
            id: 'session-replacement',
            title: 'Replacement stream',
        });
        listener?.(previous);
        listener?.(replacement);

        listener?.({
            ...previous,
            restoredFromSessionId: replacement.id,
            updatedAt: '2026-03-07T10:00:20.000Z',
        });

        expect(service.activeSession()).toMatchObject({
            id: previous.id,
            status: 'opened',
        });
        expect(service.visibleSession()?.id).toBe(previous.id);
    });
});
