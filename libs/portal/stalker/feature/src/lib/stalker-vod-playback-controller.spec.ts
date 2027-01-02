import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { signal } from '@angular/core';
import type { NotificationService } from '@iptvnator/services/notifications';
import type { TranslateService } from '@ngx-translate/core';
import type {
    Logger,
    PortalPlaybackPositions,
    PortalPlayer,
} from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { StalkerVodPlaybackController } from './stalker-vod-playback-controller';

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((resolver) => {
        resolve = resolver;
    });

    return {
        promise,
        resolve,
    };
}

function createPosition(
    contentXtreamId: number,
    positionSeconds: number
): PlaybackPositionData {
    return {
        contentXtreamId,
        contentType: 'vod',
        positionSeconds,
        durationSeconds: 100,
    };
}

function createController(
    playbackOwnerKey?: () => string,
    tracksPosition?: (position: PlaybackPositionData) => boolean
) {
    const inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    const selectedVodPosition = signal<PlaybackPositionData | null>(null);
    const playbackPositions = {
        savePlaybackPosition: jest.fn(),
        getPlaybackPosition: jest.fn(),
        getSeriesPlaybackPositions: jest.fn(),
        getAllPlaybackPositions: jest.fn(),
        clearPlaybackPosition: jest.fn(),
    } as unknown as jest.Mocked<PortalPlaybackPositions>;
    const portalPlayer = {
        isEmbeddedPlayer: jest.fn(() => true),
        openPlayer: jest.fn(),
        openResolvedPlayback: jest.fn(),
        openExternalPlayback: jest.fn(),
    } as unknown as jest.Mocked<PortalPlayer>;
    const notifications = {
        success: jest.fn(),
        error: jest.fn(),
    } as unknown as NotificationService;
    const translateService = {
        instant: jest.fn((key: string) => key),
    } as unknown as TranslateService;
    const logger = {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    } as unknown as Logger;

    const controller = new StalkerVodPlaybackController({
        inlinePlayback,
        selectedVodPosition,
        playbackPositions,
        portalPlayer,
        notifications,
        translateService,
        logger,
        playbackErrorLogMessage: 'Playback failed',
        playbackOwnerKey,
        tracksPosition,
    });

    return {
        controller,
        portalPlayer,
        inlinePlayback,
        playbackPositions,
        selectedVodPosition,
    };
}

describe('StalkerVodPlaybackController', () => {
    afterEach(() => setActivePersonalScope('shared'));

    it.each([true, false])(
        'retires a Search start after switching profiles away and back, inline=%s',
        async (inline) => {
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            const {
                controller,
                inlinePlayback,
                playbackPositions,
                portalPlayer,
            } = createController(() => 'source:7');
            portalPlayer.isEmbeddedPlayer.mockReturnValue(inline);
            const pending = createDeferred<ResolvedPortalPlayback>();
            const start = controller.startVodPlayback(() => pending.promise);
            setActivePersonalScope('shared');
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            pending.resolve({
                streamUrl: 'https://media.example.test/movie',
                title: 'Synthetic movie',
                startTime: 120,
                contentInfo: {
                    playlistId: 'source',
                    contentXtreamId: 7,
                    contentType: 'vod',
                },
            });
            await start;
            controller.handleInlineTimeUpdate({
                currentTime: 121,
                duration: 300,
            });
            expect(inlinePlayback()).toBeNull();
            expect(portalPlayer.openResolvedPlayback).not.toHaveBeenCalled();
            expect(
                playbackPositions.savePlaybackPosition
            ).not.toHaveBeenCalled();
            expect(controller.playbackStartPending()).toBe(false);
        }
    );

    it('keeps an explicit launch retired after a profile switch even if it is rebased', () => {
        const { controller } = createController(() => 'source:7');
        const pending = controller.beginPendingStart();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        expect(pending.isCurrent()).toBe(false);
        pending.rebase();
        expect(pending.isCurrent()).toBe(false);
        pending.settle();
    });

    it('does not publish an outgoing profile position read into Search', async () => {
        const { controller, selectedVodPosition, playbackPositions } =
            createController(() => 'source:7');
        const stored = createDeferred<PlaybackPositionData | null>();
        playbackPositions.getPlaybackPosition.mockReturnValueOnce(
            stored.promise
        );
        const loading = controller.loadSelectedVodPosition('source', 7);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        stored.resolve(createPosition(7, 120));
        await loading;
        expect(selectedVodPosition()).toBeNull();
        expect(controller.positionLoaded()).toBe(false);
    });

    it('saves the final native seek within the ordinary playback throttle', () => {
        const {
            controller,
            inlinePlayback,
            playbackPositions,
            selectedVodPosition,
        } = createController();
        inlinePlayback.set({
            title: 'Synthetic movie',
            streamUrl: 'https://media.example.test/synthetic.mp4',
            contentInfo: {
                playlistId: 'synthetic-playlist',
                contentType: 'vod',
                contentXtreamId: 17,
            },
        });
        controller.handleInlineTimeUpdate({ currentTime: 21, duration: 90 });
        controller.handleInlineTimeUpdate({ currentTime: 22, duration: 90 });
        expect(playbackPositions.savePlaybackPosition).toHaveBeenCalledTimes(1);
        controller.handleInlineTimeUpdate({
            currentTime: 60,
            duration: 90,
            checkpoint: true,
        });
        expect(playbackPositions.savePlaybackPosition).toHaveBeenCalledTimes(2);
        expect(selectedVodPosition()?.positionSeconds).toBe(60);
    });

    it('plays a copy from another source and keeps its position off the page', () => {
        const tracksPosition = jest.fn(() => false);
        const { controller, inlinePlayback, playbackPositions, ...rest } =
            createController(undefined, tracksPosition);
        const host = controller.sourcesHost();
        host.mount({
            title: 'Synthetic movie',
            streamUrl: 'https://media.example.test/copy.mp4',
            contentInfo: {
                playlistId: 'other-playlist',
                contentType: 'vod',
                contentXtreamId: 7,
            },
        });
        controller.handleInlineTimeUpdate({ currentTime: 21, duration: 90 });

        expect(playbackPositions.savePlaybackPosition).toHaveBeenCalledWith(
            'other-playlist',
            expect.objectContaining({ contentXtreamId: 7, positionSeconds: 21 })
        );
        expect(tracksPosition).toHaveBeenCalled();
        expect(host.position()).toBeNull();
        expect(rest.selectedVodPosition()).toBeNull();

        host.closeInlinePlayer();
        expect(inlinePlayback()).toBeNull();
        const pending = host.beginStart();
        expect(controller.playbackStartPending()).toBe(true);
        pending.settle();
        expect(controller.playbackStartPending()).toBe(false);
    });

    it('does not overwrite the resume point before the engine reaches it', () => {
        // Search, Favorites and Recent resume through this controller.
        const { controller, inlinePlayback, playbackPositions } =
            createController();
        (
            inlinePlayback as unknown as {
                set(value: ResolvedPortalPlayback): void;
            }
        ).set({
            streamUrl: 'https://cdn.example/movie.mkv',
            title: 'Synthetic Film',
            isLive: false,
            startTime: 2400,
            contentInfo: {
                playlistId: 'stalker-1',
                contentXtreamId: 7,
                contentType: 'vod',
            },
        });

        // The engine reports ~0 before its seek to startTime lands.
        controller.handleInlineTimeUpdate({ currentTime: 0.4, duration: 5400 });
        expect(playbackPositions.savePlaybackPosition).not.toHaveBeenCalled();

        controller.handleInlineTimeUpdate({
            currentTime: 2401,
            duration: 5400,
        });
        expect(playbackPositions.savePlaybackPosition).toHaveBeenCalledWith(
            'stalker-1',
            expect.objectContaining({ positionSeconds: 2401 })
        );
    });

    describe('closing the inline player', () => {
        const movie = (contentXtreamId: number): ResolvedPortalPlayback => ({
            title: 'Synthetic movie',
            streamUrl: 'https://media.example.test/synthetic.mp4',
            contentInfo: {
                playlistId: 'synthetic-playlist',
                contentType: 'vod',
                contentXtreamId,
            },
        });

        function playUntil(
            controller: StalkerVodPlaybackController,
            from: number,
            to: number
        ): void {
            for (let second = from; second <= to; second++) {
                controller.handleInlineTimeUpdate({
                    currentTime: second,
                    duration: 5400,
                });
            }
        }

        it('saves the latest position the throttle held back', () => {
            const {
                controller,
                inlinePlayback,
                playbackPositions,
                selectedVodPosition,
            } = createController();
            inlinePlayback.set(movie(17));
            playUntil(controller, 600, 614);

            controller.closeInlinePlayer();

            expect(
                playbackPositions.savePlaybackPosition
            ).toHaveBeenLastCalledWith(
                'synthetic-playlist',
                expect.objectContaining({
                    contentXtreamId: 17,
                    positionSeconds: 614,
                })
            );
            // Resume on the still-open detail starts from there too.
            expect(selectedVodPosition()?.positionSeconds).toBe(614);
        });

        it('saves the superseded movie under its own key when another starts', async () => {
            const { controller, inlinePlayback, playbackPositions } =
                createController();
            inlinePlayback.set(movie(17));
            playUntil(controller, 600, 614);

            await controller.startVodPlayback(async () => movie(18));

            expect(
                playbackPositions.savePlaybackPosition
            ).toHaveBeenLastCalledWith(
                'synthetic-playlist',
                expect.objectContaining({
                    contentXtreamId: 17,
                    positionSeconds: 614,
                })
            );
            expect(inlinePlayback()?.contentInfo?.contentXtreamId).toBe(18);
        });

        it('keeps the old row out of the next movie shown on the page', () => {
            let owner = 'movie-17';
            const { controller, inlinePlayback, selectedVodPosition } =
                createController(() => owner);
            inlinePlayback.set(movie(17));
            playUntil(controller, 600, 614);
            owner = 'movie-18';
            selectedVodPosition.set(createPosition(18, 30));

            controller.closeInlinePlayer();

            expect(selectedVodPosition()?.contentXtreamId).toBe(18);
        });
    });

    it('ignores stale VOD position loads that resolve after a newer selection', async () => {
        const { controller, playbackPositions, selectedVodPosition } =
            createController();
        const olderLoad = createDeferred<PlaybackPositionData | null>();
        const newerLoad = createDeferred<PlaybackPositionData | null>();

        playbackPositions.getPlaybackPosition.mockImplementation(
            (_playlistId, vodId) =>
                vodId === 101 ? olderLoad.promise : newerLoad.promise
        );

        const olderLoadPromise = controller.loadSelectedVodPosition(
            'playlist-1',
            101
        );
        const newerLoadPromise = controller.loadSelectedVodPosition(
            'playlist-1',
            202
        );

        newerLoad.resolve(createPosition(202, 20));
        await newerLoadPromise;
        expect(selectedVodPosition()?.contentXtreamId).toBe(202);

        olderLoad.resolve(createPosition(101, 10));
        await olderLoadPromise;
        expect(selectedVodPosition()?.contentXtreamId).toBe(202);
        expect(selectedVodPosition()?.positionSeconds).toBe(20);
    });

    it('does not hold a reopened movie with a start its earlier visit left pending', () => {
        let owner = 'movie-a';
        const { controller } = createController(() => owner);
        const pending = controller.beginPendingStart();
        expect(controller.playbackStartPending()).toBe(true);

        // Back out of the movie while the portal request hangs, then
        // reopen it: the new visit must be playable.
        owner = '';
        controller.retirePendingStart('movie-a');
        owner = 'movie-a';
        expect(controller.playbackStartPending()).toBe(false);
        expect(pending.isCurrent()).toBe(true);

        pending.settle();
        expect(controller.playbackStartPending()).toBe(false);
    });

    it('does not mount playback that resolves after the detail closes', async () => {
        const { controller, inlinePlayback } = createController();
        const pending = createDeferred<ResolvedPortalPlayback>();
        const playback = controller.startVodPlayback(() => pending.promise);

        controller.closeInlinePlayer();
        pending.resolve({
            streamUrl: 'https://stale.example/movie.mpg',
            title: 'Stale movie',
        });
        await playback;

        expect(inlinePlayback()).toBeNull();
    });

    it('keeps the newest VOD request when resolutions finish out of order', async () => {
        const { controller, inlinePlayback } = createController();
        const older = createDeferred<ResolvedPortalPlayback>();
        const newer = createDeferred<ResolvedPortalPlayback>();
        const olderRequest = controller.startVodPlayback(() => older.promise);
        const newerRequest = controller.startVodPlayback(() => newer.promise);
        const newestPlayback = {
            streamUrl: 'https://new.example/movie.mpg',
            title: 'Newest movie',
        };

        newer.resolve(newestPlayback);
        older.resolve({
            streamUrl: 'https://old.example/movie.mpg',
            title: 'Old movie',
        });
        await Promise.all([olderRequest, newerRequest]);

        expect(inlinePlayback()).toBe(newestPlayback);
    });
});
