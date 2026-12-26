import { AsyncPipe } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    NavigationEnd,
    NavigationStart,
    Router,
    type Event as RouterEvent,
} from '@angular/router';
import { Store } from '@ngrx/store';
import { StorageMap } from '@ngx-pwa/local-storage';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { BehaviorSubject, EMPTY, Subject, of } from 'rxjs';
import {
    ChannelActions,
    EpgActions,
    selectActive,
    selectActiveEpgProgram,
    selectActivePlaybackUrl,
    selectChannels,
    selectChannelsLoading,
    selectCurrentEpgProgram,
} from '@iptvnator/m3u-state';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    DataService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import {
    Channel,
    EpgProgram,
    Settings,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { FiniteStreamsService } from '@iptvnator/playback/data-access';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import type { VideoPlayerComponent as VideoPlayerComponentInstance } from './video-player.component';
import {
    buildAiringProgram,
    translateServiceProvider,
} from './video-player.spec-harness';

// The component's chain reaches video.js (ui/playback → VjsPlayer); the CJS
// bundle breaks under the ESM jest environment, so it is mocked before the
// dynamic import evaluates the chain.
jest.unstable_mockModule('video.js', () => ({
    default: jest.fn(),
}));
jest.unstable_mockModule('videojs-contrib-quality-levels', () => ({}));
jest.unstable_mockModule('videojs-quality-selector-hls', () => ({}));

/**
 * The M3U movie recognition gate: which channels swap the player + EPG zone
 * for the VOD detail host. Separate from `video-player.component.spec.ts`
 * only because that file sits at the max-lines test budget; the harness here
 * is the minimal subset needed to render the layout branch.
 */
describe('VideoPlayerComponent — M3U movie recognition gate', () => {
    let VideoPlayerComponent: typeof import('./video-player.component').VideoPlayerComponent;
    let fixture: ComponentFixture<VideoPlayerComponentInstance>;
    let component: VideoPlayerComponentInstance;

    const routerEvents = new Subject<RouterEvent>();
    const playlistId = signal('playlist-1');
    const activeChannel = signal<Channel | null>(null);
    const activePlaybackUrl = signal<string | null>(null);
    const channels = signal<Channel[]>([]);
    const channelsLoading = signal(false);
    const currentEpgProgram = signal<EpgProgram | null>(null);
    const activeEpgProgram = signal<EpgProgram | null>(null);
    const channels$ = new BehaviorSubject<Channel[]>([]);
    const activeChannel$ = new BehaviorSubject<Channel | null>(null);
    const currentEpgProgram$ = new BehaviorSubject<EpgProgram | null>(null);
    const epgPrograms$ = new BehaviorSubject<EpgProgram[]>([]);

    const player = signal<VideoPlayer>(VideoPlayer.VideoJs);
    const showCaptions = signal(false);
    const stripCountryPrefix = signal(false);
    const m3uVodDetails = signal<boolean | undefined>(true);
    const tmdbEnabled = signal(true);

    const storeMock = {
        dispatch: jest.fn(),
        selectSignal: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectActive:
                    return activeChannel;
                case selectActivePlaybackUrl:
                    return activePlaybackUrl;
                case selectChannels:
                    return channels;
                case selectChannelsLoading:
                    return channelsLoading;
                case selectCurrentEpgProgram:
                    return currentEpgProgram;
                case selectActiveEpgProgram:
                    return activeEpgProgram;
                default:
                    return signal(null);
            }
        }),
        select: jest.fn((selector: unknown) => {
            switch (selector) {
                case selectChannels:
                    return channels$.asObservable();
                case selectActive:
                    return activeChannel$.asObservable();
                case selectCurrentEpgProgram:
                    return currentEpgProgram$.asObservable();
                default:
                    return of(null);
            }
        }),
    };

    const liveChannel: Channel = {
        id: 'channel-1',
        url: 'http://localhost/live.m3u8',
        name: 'Sample TV',
        epgParams: '',
        radio: 'false',
        tvg: {
            id: 'sample-tvg-id',
            logo: 'http://localhost/logo.png',
            name: 'Sample TV',
        },
    } as Channel;

    const movieChannel: Channel = {
        ...liveChannel,
        id: 'movie-1',
        name: 'Dune (2021) 1080p',
        url: 'http://host/movie/user/pass/1.mkv',
        tvg: { ...liveChannel.tvg, id: '' },
    };

    beforeAll(async () => {
        ({ VideoPlayerComponent } = await import('./video-player.component'));
    });

    function syncStoreState(channel: Channel | null): void {
        activeChannel.set(channel);
        activeChannel$.next(channel);
        channels.set(channel ? [channel] : []);
        channels$.next(channel ? [channel] : []);
    }

    beforeEach(async () => {
        syncStoreState(null);
        activePlaybackUrl.set(null);
        activeEpgProgram.set(null);
        m3uVodDetails.set(true);
        tmdbEnabled.set(true);

        await TestBed.configureTestingModule({
            imports: [VideoPlayerComponent],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        params: of({ id: playlistId(), view: 'all' }),
                        queryParams: of({}),
                        snapshot: {
                            queryParams: {},
                        },
                    },
                },
                {
                    provide: Router,
                    useValue: {
                        url: '/workspace/playlists/playlist-1/all',
                        events: routerEvents.asObservable(),
                        navigate: jest.fn(),
                        currentNavigation: jest.fn().mockReturnValue(null),
                    },
                },
                { provide: Store, useValue: storeMock },
                translateServiceProvider,
                { provide: DataService, useValue: { sendIpcEvent: jest.fn() } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: true,
                        isElectron: false,
                        supportsRemoteControl: false,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylist: jest.fn(() =>
                            of({ playlist: { items: [] }, favorites: [] })
                        ),
                        getPlaylistWithGlobalFavorites: jest.fn(() =>
                            of({ playlist: { items: [] }, favorites: [] })
                        ),
                        addM3uRecentlyViewed: jest.fn(() =>
                            of({ recentlyViewed: [] })
                        ),
                    },
                },
                {
                    provide: EpgService,
                    useValue: {
                        epgDataRefreshed$: EMPTY,
                        currentEpgPrograms$: epgPrograms$.asObservable(),
                        getChannelMetadataForChannels: () => of(new Map()),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: { resolvedPlaylistId: playlistId },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        player,
                        miniPlayerEnabled: signal(true),
                        showCaptions,
                        stripCountryPrefix,
                        m3uVodDetails,
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                        epgUrl: signal<string[]>([]),
                    },
                },
                {
                    provide: StorageMap,
                    useValue: {
                        get: jest.fn(() =>
                            of({
                                player: player(),
                                showCaptions: showCaptions(),
                            } as Partial<Settings>)
                        ),
                    },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled: () => tmdbEnabled() },
                },
            ],
        })
            // The layout branch is the subject; everything below it renders
            // as inert unknown elements.
            .overrideComponent(VideoPlayerComponent, {
                set: {
                    imports: [
                        AsyncPipe,
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                    schemas: [NO_ERRORS_SCHEMA],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(VideoPlayerComponent);
        component = fixture.componentInstance;
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('routes a recognized movie to the VOD detail host instead of the EPG zone', () => {
        syncStoreState(movieChannel);
        fixture.detectChanges();

        expect(component.showMovieDetail()).toBe(true);
        expect(
            fixture.nativeElement.querySelector('app-m3u-vod-detail')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).toBeNull();
        expect(fixture.nativeElement.querySelector('.video-player')).toBeNull();
    });

    it('keeps the live layout for a live channel', () => {
        syncStoreState(liveChannel);
        fixture.detectChanges();

        expect(component.showMovieDetail()).toBe(false);
        expect(
            fixture.nativeElement.querySelector('app-m3u-vod-detail')
        ).toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).not.toBeNull();
    });

    it('stays off when the settings toggle is disabled', () => {
        m3uVodDetails.set(false);
        syncStoreState(movieChannel);
        fixture.detectChanges();

        expect(component.showMovieDetail()).toBe(false);
        expect(
            fixture.nativeElement.querySelector('app-m3u-vod-detail')
        ).toBeNull();
        expect(fixture.nativeElement.querySelector('.epg')).not.toBeNull();
    });

    it('stays off while TMDB enrichment is not enabled', () => {
        tmdbEnabled.set(false);
        syncStoreState(movieChannel);
        fixture.detectChanges();

        expect(component.showMovieDetail()).toBe(false);
    });

    it('treats a missing toggle value as enabled (default on)', () => {
        m3uVodDetails.set(undefined);
        syncStoreState(movieChannel);
        fixture.detectChanges();

        expect(component.showMovieDetail()).toBe(true);
    });

    describe('a film whose URL looks like a channel', () => {
        const film: Channel = {
            ...liveChannel,
            name: 'Dune (2021)',
            url: 'http://localhost/dune.ism/.m3u8',
        };
        const found = (seconds: number, channel = film) => {
            TestBed.inject(FiniteStreamsService).report(channel.url, seconds);
            fixture.detectChanges();
        };

        it('starts live and becomes a movie once its length is known', () => {
            syncStoreState(film);
            fixture.detectChanges();
            expect(component.showMovieDetail()).toBe(false);
            expect(component.embeddedPlayback()).toMatchObject({
                isLive: true,
                isLiveAssumed: true,
            });

            found(734);

            expect(component.showMovieDetail()).toBe(true);
            expect(component.embeddedPlayback()?.isLive).toBe(false);
        });

        it('keeps the channel layout for a short clip and an episode', () => {
            syncStoreState(film);
            found(300);
            expect(component.showMovieDetail()).toBe(false);
            expect(component.embeddedPlayback()?.isLive).toBe(false);

            const episode = {
                ...film,
                name: 'Show S01E02',
                url: 'http://localhost/episode.ism/.m3u8',
            };
            syncStoreState(episode);
            found(1500, episode);
            expect(component.showMovieDetail()).toBe(false);
            expect(component.embeddedPlayback()?.isLive).toBe(false);
        });

        it('keeps the player for a film found in fullscreen until another channel opens', () => {
            syncStoreState(film);
            fixture.detectChanges();
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                value: document.body,
            });
            try {
                found(734);
                expect(component.showMovieDetail()).toBe(false);
                expect(component.embeddedPlayback()?.isLive).toBe(false);
            } finally {
                Reflect.deleteProperty(document, 'fullscreenElement');
            }

            // Later changes must not restart the film on the movie page.
            syncStoreState({ ...film });
            found(735);
            expect(component.showMovieDetail()).toBe(false);

            syncStoreState(liveChannel);
            fixture.detectChanges();
            syncStoreState(film);
            fixture.detectChanges();
            expect(component.showMovieDetail()).toBe(true);
        });
    });

    it.each([
        [false, false, false],
        [true, false, false],
        [false, true, false],
        [true, true, false],
        [false, false, true],
        [true, false, true],
    ])(
        'reopens the right mini player row (archive: %s, refreshed: %s, same id: %s)',
        async (archive, refreshed, sameId) => {
            const mini = TestBed.inject(MiniPlayerService);
            const selected = {
                ...liveChannel,
                id: sameId ? liveChannel.id : 'second-row',
                name: 'Second channel',
            };
            const program = buildAiringProgram('Replay');
            const playbackUrl = 'https://media.example.test/replay.ts';
            syncStoreState(selected);
            if (archive) {
                activePlaybackUrl.set(playbackUrl);
                activeEpgProgram.set(program);
            }
            fixture.detectChanges();

            const playback = component.embeddedPlayback();
            if (!playback) throw new Error('Expected a selected M3U channel');
            mini.pageStreamOpened(playback.streamUrl, VideoPlayer.VideoJs);
            const dashboard = '/workspace/dashboard';
            routerEvents.next(new NavigationStart(1, dashboard));
            mini.pageStreamClosed({
                playback,
                player: VideoPlayer.VideoJs,
                isLive: !archive,
                position: 35,
            });
            routerEvents.next(new NavigationEnd(1, dashboard, dashboard));
            // The navigation settles after the player capability check.
            await Promise.resolve();
            await Promise.resolve();
            expect(mini.returnTarget()?.state).toEqual({
                openM3uChannelId: selected.id,
            });

            // The user has already reopened the same playlist. The router
            // would skip navigation. Rows may arrive after the expand request.
            syncStoreState(null);
            activePlaybackUrl.set(null);
            activeEpgProgram.set(null);
            fixture.detectChanges();
            storeMock.dispatch.mockClear();
            await mini.expand(48);
            fixture.detectChanges();
            expect(mini.reopenInPlace()).not.toBeNull();
            const expected = refreshed
                ? { ...selected, id: 'new-id' }
                : selected;
            if (refreshed) {
                channelsLoading.set(true);
                channels.set([liveChannel]);
                fixture.detectChanges();
                expect(mini.reopenInPlace()).not.toBeNull();
                channelsLoading.set(false);
                channels.set([liveChannel, expected]);
                fixture.detectChanges();
                expect(mini.reopenInPlace()).not.toBeNull();
                expect(storeMock.dispatch).not.toHaveBeenCalledWith(
                    expect.objectContaining({
                        type: ChannelActions.setActiveChannel.type,
                    })
                );
            }
            if (sameId && !archive) activeChannel.set(liveChannel);
            channels.set(refreshed ? [expected] : [liveChannel, selected]);
            fixture.detectChanges();
            expect(mini.reopenInPlace()).toBeNull();
            expect(storeMock.dispatch).toHaveBeenCalledWith(
                ChannelActions.setActiveChannel({
                    channel: expected,
                    ...(archive ? { skipExternalPlayback: true } : {}),
                })
            );
            if (archive) {
                expect(storeMock.dispatch).toHaveBeenCalledWith(
                    EpgActions.setActivePlaybackUrl({ playbackUrl, program })
                );
                expect(mini.returnPosition(playbackUrl)).toBe(48);
            }
        }
    );

    it.each([
        ['favorites', 'playlist-1'],
        ['recent', 'playlist-1'],
        ['favorites', 'other-playlist'],
    ])(
        'matches a unique URL only in the same playlist (%s, %s)',
        async (view, owner) => {
            const mini = TestBed.inject(MiniPlayerService);
            mini.show(mini.reserve(), {
                returnUrl: `/workspace/playlists/playlist-1/${view}`,
                returnState: null,
                isLive: true,
                position: 0,
                playback: {
                    title: 'Test channel',
                    streamUrl: liveChannel.url,
                    catalogIdentity: {
                        playlistId: owner,
                        type: 'live',
                        id: 'old-row',
                    },
                },
            });
            await mini.expand();
            channels.set([liveChannel, { ...liveChannel, id: 'other-row' }]);
            fixture.detectChanges();
            expect(mini.reopenInPlace()).not.toBeNull();
            storeMock.dispatch.mockClear();
            channels.set([liveChannel]);
            fixture.detectChanges();
            if (owner !== playlistId()) {
                expect(mini.reopenInPlace()).not.toBeNull();
                return;
            }
            expect(mini.reopenInPlace()).toBeNull();
            expect(storeMock.dispatch).toHaveBeenCalledWith(
                ChannelActions.setActiveChannel({ channel: liveChannel })
            );
        }
    );

    it('starts a movie where the mini player left it', () => {
        jest.spyOn(
            TestBed.inject(MiniPlayerService),
            'returnPosition'
        ).mockImplementation((url) =>
            url === movieChannel.url ? 410 : undefined
        );
        syncStoreState(movieChannel);
        fixture.detectChanges();

        // An M3U movie has no saved position of its own.
        expect(component.embeddedPlayback()?.startTime).toBe(410);

        syncStoreState(liveChannel);
        fixture.detectChanges();
        expect(component.embeddedPlayback()?.startTime).toBeUndefined();
    });

    describe('playback mode is independent of movie metadata', () => {
        it.each([
            [false, true],
            [true, false],
            [false, false],
            [true, true],
        ])(
            'plays files as VOD with TMDB=%s and details=%s',
            (tmdb, details) => {
                tmdbEnabled.set(tmdb);
                m3uVodDetails.set(details);
                syncStoreState({
                    ...movieChannel,
                    url: 'http://host/dune.mp4',
                });
                fixture.detectChanges();

                expect(component.embeddedPlayback()?.isLive).toBe(false);
                expect(component.showMovieDetail()).toBe(tmdb && details);
            }
        );

        it.each([true, false])('plays episodes as VOD with TMDB=%s', (tmdb) => {
            tmdbEnabled.set(tmdb);
            for (const url of [
                'http://host/episode.mkv',
                'http://host/series/123',
            ]) {
                syncStoreState({ ...movieChannel, name: 'Show S01E02', url });
                fixture.detectChanges();

                expect(component.embeddedPlayback()?.isLive).toBe(false);
                expect(component.showMovieDetail()).toBe(false);
            }
        });

        it('updates mode when switching live → movie → episode → live', () => {
            tmdbEnabled.set(false);
            for (const [channel, isLive] of [
                [liveChannel, true],
                [movieChannel, false],
                [{ ...movieChannel, url: 'http://host/series/123' }, false],
                [liveChannel, true],
            ] as const) {
                syncStoreState(channel);
                fixture.detectChanges();
                expect(component.embeddedPlayback()?.isLive).toBe(isLive);
            }
        });

        it('keeps catch-up non-live and restores live on return', () => {
            syncStoreState(liveChannel);
            activePlaybackUrl.set('http://host/archive.m3u8');
            fixture.detectChanges();
            expect(component.embeddedPlayback()?.isLive).toBe(false);
            expect(component.embeddedPlayback()?.streamUrl).toBe(
                'http://host/archive.m3u8'
            );

            activePlaybackUrl.set(null);
            fixture.detectChanges();
            expect(component.embeddedPlayback()?.isLive).toBe(true);
        });

        it('does not rebuild the playback payload when metadata settings change', () => {
            syncStoreState(movieChannel);
            fixture.detectChanges();
            const playback = component.embeddedPlayback();

            tmdbEnabled.set(false);
            m3uVodDetails.set(false);
            fixture.detectChanges();
            expect(component.embeddedPlayback()).toBe(playback);
        });
    });

    describe('volume handed to each new player', () => {
        afterEach(() => localStorage.removeItem('volume'));

        it('re-reads the shared volume bus on every channel change', () => {
            localStorage.setItem('volume', '0.4');
            syncStoreState(movieChannel);
            fixture.detectChanges();
            expect(component.volume()).toBe(0.4);

            // The engines persist straight to localStorage and never call
            // back, so a volume set inside the player is only visible there.
            localStorage.setItem('volume', '0.15');
            syncStoreState(liveChannel);
            fixture.detectChanges();

            expect(component.volume()).toBe(0.15);
        });

        it.each(['not-a-number', '', '  ', '5', '-1'])(
            'falls back to full volume for the stored value %p',
            (stored) => {
                localStorage.setItem('volume', stored);
                syncStoreState(movieChannel);
                fixture.detectChanges();

                expect(component.volume()).toBe(1);
            }
        );

        it('falls back to full volume when nothing is stored yet', () => {
            localStorage.removeItem('volume');
            syncStoreState(movieChannel);
            fixture.detectChanges();

            // `Number(null)` is 0 — a first run must not start muted.
            expect(component.volume()).toBe(1);
        });

        it('keeps a stored silence', () => {
            localStorage.setItem('volume', '0');
            syncStoreState(movieChannel);
            fixture.detectChanges();

            expect(component.volume()).toBe(0);
        });

        it('refreshes from the bus when the detail host remounts the player', () => {
            localStorage.setItem('volume', '0.9');
            syncStoreState(movieChannel);
            fixture.detectChanges();
            expect(component.volume()).toBe(0.9);

            // Engine-side change during playback, then Browse → Play on the
            // SAME channel: no channel change, so only this call refreshes.
            localStorage.setItem('volume', '0.25');
            component.refreshVolumeFromBus();

            expect(component.volume()).toBe(0.25);
        });

        it('re-reads even when the next entry shares the previous id', () => {
            // One stream listed under two groups can share the same id.
            // Pins the user-visible guarantee independently of what the
            // linkedSignal source happens to derive.
            localStorage.setItem('volume', '0.8');
            syncStoreState(movieChannel);
            fixture.detectChanges();
            expect(component.volume()).toBe(0.8);

            localStorage.setItem('volume', '0.2');
            syncStoreState({ ...movieChannel, group: { title: 'New' } });
            fixture.detectChanges();

            expect(component.volume()).toBe(0.2);
        });
    });
});
