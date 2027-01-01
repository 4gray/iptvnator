import { signal } from '@angular/core';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import { TestBed } from '@angular/core/testing';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import type {
    PlaybackPositionData,
    PlayerContentInfo,
    XtreamVodDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { VodDetailsPlaybackService } from './vod-details-playback.service';

/**
 * Which external session this page owns.
 *
 * Multi-source can launch MPV/VLC for a movie in ANOTHER playlist, and the
 * session then carries that playlist's ids — so the matcher decides whether
 * the primary button can stop it or silently launches a second player.
 */
describe('VodDetailsPlaybackService — external session ownership', () => {
    const ROUTE_PLAYLIST = 'playlist-1';
    const ROUTE_VOD_ID = 650020;

    let service: VodDetailsPlaybackService;
    /** The bridge callback the service registers at construction. */
    let positionListener: ((data: PlaybackPositionData) => void) | undefined;
    const addRecentItem = jest.fn();
    const xtreamDataSource = {
        supportsPortableHistory: jest.fn().mockResolvedValue(false),
        getContentByXtreamId: jest.fn(),
        addRecentItem: jest.fn(),
    };
    const activeSession = signal<unknown>(null);
    const closeSession = jest.fn().mockResolvedValue(undefined);
    const openResolvedPlayback = jest.fn();
    const openExternalPlayback = jest.fn();
    const supersedePendingSwitch = jest.fn();
    const activeSource = signal<PlayerContentInfo | null>(null);
    const currentPlaylist = signal<
        Pick<XtreamPlaylistData, 'id' | 'userAgent' | 'referrer' | 'origin'>
    >({ id: ROUTE_PLAYLIST });
    const routeVodId = signal(ROUTE_VOD_ID);
    const getPlaybackPosition = jest.fn();
    const savePlaybackPosition = jest.fn();

    function deferred<T>() {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>((resolvePromise) => {
            resolve = resolvePromise;
        });

        return { promise, resolve };
    }

    function positionFor(
        playlistId: string,
        contentXtreamId: number,
        positionSeconds: number
    ): PlaybackPositionData {
        return {
            playlistId,
            contentXtreamId,
            contentType: 'vod',
            positionSeconds,
            durationSeconds: 7744,
        };
    }

    function sessionFor(playlistId: string, contentXtreamId: number) {
        return {
            player: 'mpv',
            status: 'playing',
            canClose: true,
            contentInfo: {
                playlistId,
                contentXtreamId,
                contentType: 'vod' as const,
            },
        };
    }

    beforeEach(() => {
        xtreamDataSource.supportsPortableHistory.mockResolvedValue(false);
        activeSession.set(null);
        activeSource.set(null);
        currentPlaylist.set({ id: ROUTE_PLAYLIST });
        routeVodId.set(ROUTE_VOD_ID);
        positionListener = undefined;
        addRecentItem.mockClear();
        xtreamDataSource.getContentByXtreamId
            .mockReset()
            .mockResolvedValue({ id: 77 });
        xtreamDataSource.addRecentItem.mockReset().mockResolvedValue(undefined);
        closeSession.mockReset().mockResolvedValue(undefined);
        openResolvedPlayback
            .mockReset()
            .mockResolvedValue(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));
        openExternalPlayback
            .mockReset()
            .mockResolvedValue(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));
        supersedePendingSwitch.mockClear();
        getPlaybackPosition.mockReset();
        getPlaybackPosition.mockResolvedValue(null);
        savePlaybackPosition.mockReset();

        TestBed.configureTestingModule({
            providers: [
                VodDetailsPlaybackService,
                {
                    provide: XtreamStore,
                    useValue: {
                        currentPlaylist,
                        addRecentItem,
                        constructVodStreamUrl: jest
                            .fn()
                            .mockReturnValue('https://example.com/route.mkv'),
                    },
                },
                { provide: XTREAM_DATA_SOURCE, useValue: xtreamDataSource },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession, closeSession },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition,
                        savePlaybackPosition,
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn().mockReturnValue(false),
                        openResolvedPlayback,
                        openExternalPlayback,
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: (
                            listener: (data: PlaybackPositionData) => void
                        ) => {
                            positionListener = listener;
                            return () => undefined;
                        },
                    },
                },
            ],
        });

        service = TestBed.inject(VodDetailsPlaybackService);
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(null),
            activeSource,
            supersedePendingSwitch,
        });
    });

    describe('ordinary movie playback headers', () => {
        const movie = {
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Synthetic movie',
                container_extension: 'mkv',
            },
        } as XtreamVodDetails;

        it.each([
            ['playVod', 'inline'],
            ['resumeVod', 'inline'],
            ['playVod', 'mpv'],
            ['resumeVod', 'mpv'],
            ['playVod', 'vlc'],
            ['resumeVod', 'vlc'],
        ] as const)(
            'carries playlist headers for %s through %s',
            async (action, target) => {
                currentPlaylist.set({
                    id: ROUTE_PLAYLIST,
                    userAgent: 'SyntheticPlayer/1.0',
                    referrer: 'https://portal.example/player',
                    origin: 'https://portal.example',
                });
                service.routePlaybackPosition.set(
                    positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120)
                );
                const player = TestBed.inject(PORTAL_PLAYER);
                (player.isEmbeddedPlayer as jest.Mock).mockReturnValue(
                    target === 'inline'
                );

                await service[action](
                    movie,
                    target === 'inline' ? undefined : target
                );

                const expected = expect.objectContaining({
                    userAgent: 'SyntheticPlayer/1.0',
                    referer: 'https://portal.example/player',
                    origin: 'https://portal.example',
                    ...(action === 'resumeVod' ? { startTime: 120 } : {}),
                    contentInfo: {
                        playlistId: ROUTE_PLAYLIST,
                        contentXtreamId: ROUTE_VOD_ID,
                        contentType: 'vod',
                    },
                });
                if (target === 'inline') {
                    expect(service.inlinePlayback()).toEqual(expected);
                } else {
                    expect(openExternalPlayback).toHaveBeenCalledWith(
                        expected,
                        target
                    );
                }
            }
        );

        it('does not reuse a previous playlist header override', () => {
            currentPlaylist.set({
                id: ROUTE_PLAYLIST,
                userAgent: 'SyntheticPlayer/1.0',
                referrer: 'https://portal.example/player',
                origin: 'https://portal.example',
            });
            expect(service.buildVodPlayback(movie, false)).toMatchObject({
                userAgent: 'SyntheticPlayer/1.0',
                referer: 'https://portal.example/player',
                origin: 'https://portal.example',
            });
            currentPlaylist.set({ id: 'synthetic-other' });
            const playback = service.buildVodPlayback(movie, false);
            expect(playback?.contentInfo?.playlistId).toBe('synthetic-other');
            expect(playback?.userAgent).toBeUndefined();
            expect(playback?.referer).toBeUndefined();
            expect(playback?.origin).toBeUndefined();
        });
    });

    it('records the view when the menu opens the movie in MPV or VLC', async () => {
        const movie = {
            info: {},
            movie_data: {
                stream_id: ROUTE_VOD_ID,
                name: 'Route movie',
                container_extension: 'mkv',
            },
        } as never;
        const launch = service.playVod(movie, 'vlc');
        expect(launch).not.toBeNull();
        await launch;

        expect(openExternalPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: 'https://example.com/route.mkv',
            }),
            'vlc'
        );
        expect(addRecentItem).not.toHaveBeenCalled();
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });
        expect(addRecentItem).toHaveBeenCalledWith(
            expect.objectContaining({
                xtreamId: ROUTE_VOD_ID,
                contentType: 'movie',
            })
        );
    });

    it('replaces a running external session when the menu relaunches the movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Route movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);
        closeSession.mockClear();
        openExternalPlayback.mockClear();

        await service.playVod(
            {
                info: {},
                movie_data: {
                    stream_id: ROUTE_VOD_ID,
                    name: 'Route movie',
                    container_extension: 'mkv',
                },
            } as never,
            'mpv'
        );

        // Replaced, never doubled: the running player closes first.
        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openExternalPlayback.mock.invocationCallOrder[0]
        );
        expect(openExternalPlayback).toHaveBeenCalledWith(
            expect.objectContaining({
                streamUrl: 'https://example.com/route.mkv',
            }),
            'mpv'
        );
    });

    it('records the movie as recently viewed only once its stream played', async () => {
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/broken.mkv',
            title: 'Broken source',
        });
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Working source',
        });
        expect(addRecentItem).not.toHaveBeenCalled();

        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });

        expect(addRecentItem).toHaveBeenCalledTimes(1);
        const [recentItem] = addRecentItem.mock.calls[0];
        expect(recentItem).toEqual(
            expect.objectContaining({
                xtreamId: ROUTE_VOD_ID,
                contentType: 'movie',
            })
        );
        expect(recentItem.playlist()).toEqual({ id: ROUTE_PLAYLIST });
    });

    it('saves a confirmation that arrives after a playlist switch without touching the store', async () => {
        // Only a slow MPV/VLC launch can confirm after the page is gone; the
        // store's recent list belongs to the other playlist by then.
        const detail = {
            name: 'Played replacement',
            tmdb_id: 200,
            releasedate: '2026-01-01',
        } as XtreamVodInfo;
        service.bind({
            vodId: routeVodId,
            vodInfo: signal(detail),
            activeSource,
            supersedePendingSwitch,
        });
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'Slow external launch',
        });
        currentPlaylist.set({ id: 'playlist-switched-meanwhile' });
        detail.name = 'Later detail';
        detail.tmdb_id = 999;

        const saved = deferred<void>();
        xtreamDataSource.addRecentItem.mockImplementationOnce(async () => {
            saved.resolve();
        });
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/route.mkv'],
        });
        await saved.promise;

        expect(addRecentItem).not.toHaveBeenCalled();
        expect(xtreamDataSource.getContentByXtreamId).toHaveBeenCalledWith(
            ROUTE_VOD_ID,
            ROUTE_PLAYLIST,
            'movie'
        );
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 77, type: 'movie', providerId: ROUTE_VOD_ID },
            ROUTE_PLAYLIST,
            undefined,
            expect.objectContaining({
                title: 'Played replacement',
                tmdbId: 200,
                releaseYear: 2026,
            })
        );
    });

    it.each([
        ['the API-only data source', false, 1, false],
        ['the SQLite data source', true, 0, false],
        ['verified portable native history', true, 1, true],
    ])(
        'keys a late, uncached write by Xtream id only for %s',
        async (_label, sqlite: boolean, saves: number, portable: boolean) => {
            xtreamDataSource.supportsPortableHistory.mockResolvedValue(
                portable
            );
            // A partial Electron bridge still selects the API-only source.
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(sqlite);
            xtreamDataSource.getContentByXtreamId.mockResolvedValue(null);
            await service.startResolvedPlayback({
                streamUrl: 'https://example.com/route.mkv',
                title: 'Slow external launch',
            });
            currentPlaylist.set({ id: 'playlist-switched-meanwhile' });

            TestBed.inject(PlaybackHistoryGate).confirm({
                streamUrls: ['https://example.com/route.mkv'],
            });
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(xtreamDataSource.addRecentItem).toHaveBeenCalledTimes(saves);
            if (saves) {
                expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
                    {
                        id: ROUTE_VOD_ID,
                        type: 'movie',
                        providerId: ROUTE_VOD_ID,
                    },
                    ROUTE_PLAYLIST,
                    undefined,
                    expect.objectContaining({ title: 'Slow external launch' }),
                    ...(sqlite ? [expect.any(String)] : [])
                );
            }
        }
    );

    it('owns a session launched for the route’s own stream', () => {
        activeSession.set(sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID));

        expect(service.matchedExternalPlayback()).not.toBeNull();
        expect(service.isExternalStopAction()).toBe(true);
    });

    it('owns a session launched for the alternative it switched to', () => {
        // Same movie, other playlist, other stream id. Before this the page
        // disowned its own session: the button never became Stop, stopping
        // found nothing to stop, and another click opened a second player.
        activeSource.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
        });
        activeSession.set(sessionFor('playlist-2', 991));

        expect(service.matchedExternalPlayback()).not.toBeNull();
        expect(service.isExternalStopAction()).toBe(true);
    });

    it('disowns a session belonging to some other movie entirely', () => {
        activeSource.set({
            playlistId: 'playlist-2',
            contentXtreamId: 991,
            contentType: 'vod',
        });
        activeSession.set(sessionFor('playlist-3', 12345));

        expect(service.matchedExternalPlayback()).toBeNull();
        expect(service.isExternalStopAction()).toBe(false);
    });

    it('disowns an alternative session once playback moved back', () => {
        activeSession.set(sessionFor('playlist-2', 991));

        // No active alternative: the switch was undone, so that session is
        // no longer this page's to stop.
        expect(service.matchedExternalPlayback()).toBeNull();
    });

    it('disowns its previous external launch when the routed movie changes', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/route.mkv',
            title: 'First movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);

        routeVodId.set(ROUTE_VOD_ID + 1);

        expect(service.matchedExternalPlayback()).toBeNull();
        expect(service.isExternalStopAction()).toBe(false);
    });

    it('closes the previous route launch before playing the new movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/first.mkv',
            title: 'First movie',
            contentInfo: launched.contentInfo,
        });
        activeSession.set(launched);
        routeVodId.set(ROUTE_VOD_ID + 1);
        closeSession.mockClear();
        openResolvedPlayback.mockClear();

        service.playVod({
            movie_data: {
                stream_id: ROUTE_VOD_ID + 1,
                name: 'Second movie',
                container_extension: 'mkv',
            },
        } as never);
        for (let attempt = 0; attempt < 10; attempt += 1) {
            if (openResolvedPlayback.mock.calls.length > 0) break;
            await Promise.resolve();
        }

        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openResolvedPlayback.mock.invocationCallOrder[0]
        );
    });

    it('closes a diagnostic fallback before playing the next routed movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        const launch = Promise.resolve(launched);
        const trackLaunch = jest.fn();
        openExternalPlayback.mockImplementationOnce(() => {
            activeSession.set(launched);
            expect(service.isExternalLaunchPending()).toBe(true);
            expect(service.matchedExternalPlayback()).toBe(launched);
            return launch;
        });

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch,
        } as never);
        expect(trackLaunch).toHaveBeenCalledWith(launch);
        await launch;
        await Promise.resolve();

        routeVodId.set(ROUTE_VOD_ID + 1);
        closeSession.mockClear();
        openResolvedPlayback.mockClear();
        service.playVod({
            movie_data: {
                stream_id: ROUTE_VOD_ID + 1,
                name: 'Second movie',
                container_extension: 'mkv',
            },
        } as never);
        for (let attempt = 0; attempt < 10; attempt += 1) {
            if (openResolvedPlayback.mock.calls.length > 0) break;
            await Promise.resolve();
        }

        expect(closeSession).toHaveBeenCalledWith(launched);
        expect(closeSession.mock.invocationCallOrder[0]).toBeLessThan(
            openResolvedPlayback.mock.invocationCallOrder[0]
        );
    });

    it('supersedes a pending source switch before starting a diagnostic fallback', () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch: jest.fn(),
        } as never);

        expect(supersedePendingSwitch).toHaveBeenCalledTimes(1);
        expect(supersedePendingSwitch.mock.invocationCallOrder[0]).toBeLessThan(
            openExternalPlayback.mock.invocationCallOrder[0]
        );
    });

    it('closes a diagnostic fallback that resolves after its route changed', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        const pending = deferred<typeof launched>();
        const trackLaunch = jest.fn();
        openExternalPlayback.mockReturnValueOnce(pending.promise);

        service.handleExternalFallbackRequest({
            player: 'mpv',
            playback: {
                streamUrl: 'https://example.com/first.mkv',
                title: 'First movie',
                contentInfo: launched.contentInfo,
            },
            diagnostic: {},
            trackLaunch,
        } as never);
        routeVodId.set(ROUTE_VOD_ID + 1);
        pending.resolve(launched);
        await pending.promise;
        await Promise.resolve();

        expect(trackLaunch).toHaveBeenCalledWith(pending.promise);
        expect(closeSession).toHaveBeenCalledWith(launched);
    });

    it('records a source started through multi-source as recently viewed', async () => {
        // Playing an alternative from the picker, or letting a pin decide the
        // primary Play, is still watching the movie — it belongs in Recently
        // Viewed exactly as an ordinary Play does.
        //
        // Awaited: the handoff always yields once now, because replacing a
        // running external player is a round-trip even when there is none.
        await service.startResolvedPlayback({
            streamUrl: 'https://example.com/alt.mkv',
            title: 'Example Movie',
            contentInfo: {
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            },
        });
        TestBed.inject(PlaybackHistoryGate).confirm({
            streamUrls: ['https://example.com/alt.mkv'],
        });

        expect(addRecentItem).toHaveBeenCalled();
    });

    it('gives up on a resume point the source cannot reach', () => {
        // Carrying a two-hour position into a 90-minute cut: the engine can
        // never report that time, so latching on it would suppress every save
        // for the whole session and keep re-reporting the impossible start.
        service.inlinePlayback.set({
            streamUrl: 'https://example.com/short-cut.mkv',
            title: 'Example Movie',
            startTime: 7200,
            contentInfo: {
                playlistId: ROUTE_PLAYLIST,
                contentXtreamId: ROUTE_VOD_ID,
                contentType: 'vod',
            },
        });

        expect(
            service.handleInlineTimeUpdate({ currentTime: 12, duration: 5400 })
        ).toBe(true);
    });

    it('still waits for a resume point the source can reach', () => {
        service.inlinePlayback.set({
            streamUrl: 'https://example.com/full.mkv',
            title: 'Example Movie',
            startTime: 2538,
            contentInfo: {
                playlistId: ROUTE_PLAYLIST,
                contentXtreamId: ROUTE_VOD_ID,
                contentType: 'vod',
            },
        });

        expect(
            service.handleInlineTimeUpdate({ currentTime: 12, duration: 7744 })
        ).toBe(false);
    });

    describe('closing the inline player', () => {
        function playRouteMovie(from: number, to: number): void {
            service.inlinePlayback.set({
                streamUrl: 'https://example.com/route.mkv',
                title: 'Example Movie',
                contentInfo: {
                    playlistId: ROUTE_PLAYLIST,
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                },
            });
            for (let second = from; second <= to; second++) {
                service.handleInlineTimeUpdate({
                    currentTime: second,
                    duration: 7744,
                });
            }
        }

        const savedSeconds = () =>
            savePlaybackPosition.mock.calls.map(
                ([, position]) => position.positionSeconds
            );

        it('keeps the player on Back while the mini player can take it', () => {
            playRouteMovie(600, 614);
            const enabled = jest.spyOn(
                TestBed.inject(MiniPlayerService) as { enabled: () => boolean },
                'enabled'
            );

            enabled.mockReturnValue(true);
            service.closeBeforeLeaving();
            expect(service.inlinePlayback()).not.toBeNull();

            enabled.mockReturnValue(false);
            service.closeBeforeLeaving();
            expect(service.inlinePlayback()).toBeNull();
        });

        it('saves the latest position, so Resume does not go back', () => {
            playRouteMovie(600, 614);

            service.closeInlinePlayer();

            expect(savedSeconds()).toEqual([600, 614]);
            expect(savePlaybackPosition).toHaveBeenLastCalledWith(
                ROUTE_PLAYLIST,
                expect.objectContaining({ contentXtreamId: ROUTE_VOD_ID })
            );
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(614);
        });

        it('saves the movie a new start supersedes before mounting it', async () => {
            playRouteMovie(600, 614);
            openResolvedPlayback.mockResolvedValue(undefined);

            await service.playVod({
                info: {},
                movie_data: {
                    stream_id: ROUTE_VOD_ID,
                    container_extension: 'mkv',
                },
            } as unknown as XtreamVodDetails);

            expect(savedSeconds()).toEqual([600, 614]);
        });

        it('keeps the old movie out of the route it moved on to', () => {
            playRouteMovie(600, 614);
            routeVodId.set(ROUTE_VOD_ID + 1);

            service.closeInlinePlayer();

            expect(savedSeconds()).toEqual([600, 614]);
            // The flushed row is persisted but not mirrored: the page state
            // still holds the earlier tick until the route resets it.
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(600);
            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(600);
        });
    });

    describe('position updates from the bridge', () => {
        function emit(playlistId: string, contentXtreamId: number, at: number) {
            positionListener?.({
                playlistId,
                contentXtreamId,
                contentType: 'vod',
                positionSeconds: at,
                durationSeconds: 7744,
            });
        }

        it('keeps the route’s own resume point when an alternative plays', () => {
            activeSource.set({
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            });

            // An alternative's position arrives under ITS ids. Letting it stand in
            // for the route copy's row would have Resume start the route stream at
            // a timecode nobody ever reached in it.
            emit('playlist-2', 991, 4200);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(4200);
            expect(service.routePlaybackPosition()).toBeNull();
            expect(service.hasPlaybackPosition()).toBe(false);

            emit(ROUTE_PLAYLIST, ROUTE_VOD_ID, 60);
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(60);
        });

        it('takes the route stream’s progress', () => {
            emit(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(120);
        });

        it('takes the progress of the alternative it switched to', () => {
            activeSource.set({
                playlistId: 'playlist-2',
                contentXtreamId: 991,
                contentType: 'vod',
            });

            // An external player running an alternative reports under THAT
            // playlist's ids. Dropping these leaves the resume point where
            // playback started, and a later switch rewinds the whole session.
            emit('playlist-2', 991, 3600);

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(3600);
        });

        it('ignores progress for a movie this page is not showing', () => {
            emit('playlist-3', 12345, 900);

            expect(service.vodPlaybackPosition()).toBeNull();
        });
    });

    it('reports a start as pending until the previous player is closed', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        activeSession.set(launched);
        const closing = deferred<void>();
        closeSession.mockReturnValueOnce(closing.promise);

        const pending = service.startResolvedPlayback({
            streamUrl: 'https://example.com/second.mkv',
            title: 'Second movie',
            contentInfo: launched.contentInfo,
        });
        expect(service.playbackStartPending()).toBe(true);

        closing.resolve();
        await pending;

        expect(service.playbackStartPending()).toBe(false);
    });

    it('retires a Resume start waiting for an external close when the profile changes', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        activeSession.set(launched);
        const closing = deferred<void>();
        closeSession.mockReturnValueOnce(closing.promise);
        const pending = service.startResolvedPlayback({
            streamUrl: 'https://media.example.test/movie',
            title: 'Synthetic movie',
            startTime: 120,
            contentInfo: launched.contentInfo,
        });
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(service.playbackStartPending()).toBe(false);
        closing.resolve();
        expect(await pending).toBe(false);
        expect(openResolvedPlayback).not.toHaveBeenCalled();
        expect(service.inlinePlayback()).toBeNull();
    });

    it('does not carry a pending start over to the next routed movie', async () => {
        const launched = sessionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID);
        activeSession.set(launched);
        const closing = deferred<void>();
        closeSession.mockReturnValueOnce(closing.promise);

        const pending = service.startResolvedPlayback({
            streamUrl: 'https://example.com/second.mkv',
            title: 'Second movie',
            contentInfo: launched.contentInfo,
        });
        expect(service.playbackStartPending()).toBe(true);

        routeVodId.set(ROUTE_VOD_ID + 1);
        expect(service.playbackStartPending()).toBe(false);

        closing.resolve();
        await pending;
        expect(service.playbackStartPending()).toBe(false);
    });

    describe('stored position loads', () => {
        it('retires inline checkpoints and held progress when the profile changes', () => {
            service.inlinePlayback.set({
                streamUrl: 'https://media.example.test/movie',
                title: 'Synthetic movie',
                contentInfo: {
                    playlistId: ROUTE_PLAYLIST,
                    contentXtreamId: ROUTE_VOD_ID,
                    contentType: 'vod',
                },
            });
            service.handleInlineTimeUpdate({ currentTime: 10, duration: 100 });
            service.handleInlineTimeUpdate({ currentTime: 11, duration: 100 });
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            const saves = savePlaybackPosition.mock.calls.length;
            service.handleInlineTimeUpdate({
                currentTime: 12,
                duration: 100,
                checkpoint: true,
            });
            service.closeInlinePlayer();
            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
            expect(savePlaybackPosition).toHaveBeenCalledTimes(saves);
            expect(service.inlinePlayback()).toBeNull();
        });

        it.each([false, true])(
            'clears mounted resume data and retires old reads on a profile switch, inline=%s',
            async (inline) => {
                getPlaybackPosition.mockResolvedValueOnce(
                    positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120)
                );
                await service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
                expect(service.hasPlaybackPosition()).toBe(true);
                const oldRead = deferred<PlaybackPositionData | null>();
                getPlaybackPosition.mockReturnValueOnce(oldRead.promise);
                const pending = service.loadPosition(
                    ROUTE_PLAYLIST,
                    ROUTE_VOD_ID
                );
                if (inline)
                    service.inlinePlayback.set({
                        streamUrl: 'https://media.example.test/movie',
                        title: 'Synthetic movie',
                    });
                const nextRead = deferred<PlaybackPositionData | null>();
                getPlaybackPosition.mockReturnValueOnce(nextRead.promise);

                window.dispatchEvent(new Event('iptvnator-profile-switched'));
                expect(service.vodPlaybackPosition()).toBeNull();
                expect(service.routePlaybackPosition()).toBeNull();
                expect(service.hasPlaybackPosition()).toBe(false);
                expect(service.positionLoaded()).toBe(false);

                oldRead.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
                await pending;
                expect(service.routePlaybackPosition()).toBeNull();
                expect(service.positionLoaded()).toBe(false);
                if (!inline) {
                    nextRead.resolve(
                        positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 30)
                    );
                    await nextRead.promise;
                    await Promise.resolve();
                    expect(
                        service.routePlaybackPosition()?.positionSeconds
                    ).toBe(30);
                }
            }
        );

        it('drops a result after the route changes without starting another load', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            routeVodId.set(ROUTE_VOD_ID + 1);
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });

        it('drops a result for the same VOD id after the playlist changes', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            currentPlaylist.set({ id: 'playlist-2' });
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });

        it('keeps the newest valid result when an older load finishes last', async () => {
            const olderLoad = deferred<PlaybackPositionData | null>();
            const newerLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition
                .mockReturnValueOnce(olderLoad.promise)
                .mockReturnValueOnce(newerLoad.promise);

            const olderPending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            const newerPending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            newerLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 300));
            await newerPending;
            olderLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await olderPending;

            expect(service.vodPlaybackPosition()?.positionSeconds).toBe(300);
            expect(service.routePlaybackPosition()?.positionSeconds).toBe(300);
        });

        it('reports the row as loaded only once the read for the current route lands', async () => {
            const load = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(load.promise);
            expect(service.positionLoaded()).toBe(false);

            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);
            expect(service.positionLoaded()).toBe(false);
            load.resolve(null);
            await pending;
            expect(service.positionLoaded()).toBe(true);

            // A stale answer for a route that moved on never flips it back on.
            const stale = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(stale.promise);
            const stalePending = service.loadPosition(
                ROUTE_PLAYLIST,
                ROUTE_VOD_ID
            );
            expect(service.positionLoaded()).toBe(false);
            routeVodId.set(ROUTE_VOD_ID + 1);
            stale.resolve(null);
            await stalePending;
            expect(service.positionLoaded()).toBe(false);
        });

        it('drops a pending result once a row was written since the read started', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            // The manual watched toggle writes and applies a row meanwhile.
            service.discardPendingPositionLoads();
            const watched = positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 5400);
            service.routePlaybackPosition.set(watched);
            service.vodPlaybackPosition.set(watched);

            oldLoad.resolve(null);
            await pending;

            expect(service.routePlaybackPosition()).toEqual(watched);
            expect(service.vodPlaybackPosition()).toEqual(watched);
        });

        it('does not publish a pending result after destruction', async () => {
            const oldLoad = deferred<PlaybackPositionData | null>();
            getPlaybackPosition.mockReturnValueOnce(oldLoad.promise);
            const pending = service.loadPosition(ROUTE_PLAYLIST, ROUTE_VOD_ID);

            TestBed.resetTestingModule();
            oldLoad.resolve(positionFor(ROUTE_PLAYLIST, ROUTE_VOD_ID, 120));
            await pending;

            expect(service.vodPlaybackPosition()).toBeNull();
            expect(service.routePlaybackPosition()).toBeNull();
        });
    });
});
