import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';
import type { GlobalRecentItem } from '@iptvnator/workspace/dashboard/data-access';
import type { EpgProgram, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { DEFAULT_DASHBOARD_RAILS_SETTINGS } from '@iptvnator/shared/interfaces';
import {
    buildDashboardCollectionViewState,
    buildDashboardContinueWatchingActions,
    buildDashboardRailSeeAllState,
    buildDashboardRecentLiveActions,
    buildDashboardSourceActions,
    liveRailTitleKeyForSource,
    recentContentSkeletonLayout,
    shouldShowLiveFavoritesSkeleton,
    shouldShowRecentContentSkeleton,
} from './dashboard-rail.utils';
import {
    buildDashboardLiveEpgDetails,
    buildLiveEpgCardsForEnabledRails,
    buildLiveEpgLookupGroups,
    calcEpgProgress,
    formatEpgTimeRange,
    getLiveEpgProgramForCard,
    liveEpgProgramKey,
    liveEpgScopeKey,
} from './dashboard-live-epg.utils';
import {
    buildPlaybackPositionReloadKey,
    formatRemainingLabel,
    isContinueWatchingRecentItem,
    playbackProgressPercent,
} from './dashboard-playback.utils';
import { resolveDashboardHeroArtwork } from './dashboard-hero.utils';
import type { DashboardRailCard } from './dashboard-rail.component';
import { COLLECTION_VIEW_STATE_KEY } from '@iptvnator/portal/shared/util';

describe('buildDashboardSourceActions', () => {
    const basePlaylist = {
        _id: 'playlist-1',
        title: 'Playlist',
        importDate: '2026-04-24T08:00:00.000Z',
        autoRefresh: false,
    } as PlaylistMeta;

    const actionIds = (playlist: PlaylistMeta, canRefresh: boolean) =>
        buildDashboardSourceActions(playlist, canRefresh).map(
            (action) => action.id
        );

    it('exposes refresh, info, and remove for refreshable M3U sources', () => {
        const playlist = {
            ...basePlaylist,
            url: 'https://example.com/playlist.m3u',
        } as PlaylistMeta;

        expect(actionIds(playlist, true)).toEqual([
            'refresh',
            'playlist-info',
            'remove',
        ]);
    });

    it('exposes refresh, info, and remove for file-backed M3U sources', () => {
        const playlist = {
            ...basePlaylist,
            filePath: '/tmp/local-playlist.m3u',
        } as PlaylistMeta;

        expect(actionIds(playlist, true)).toEqual([
            'refresh',
            'playlist-info',
            'remove',
        ]);
    });

    it('exposes refresh, info, account, and remove for refreshable Xtream sources', () => {
        const playlist = {
            ...basePlaylist,
            serverUrl: 'https://provider.example.test',
            username: 'demo',
            password: 'secret',
        } as PlaylistMeta;

        expect(actionIds(playlist, true)).toEqual([
            'refresh',
            'playlist-info',
            'account-info',
            'remove',
        ]);
    });

    it('exposes info, account, and remove for Stalker sources', () => {
        const playlist = {
            ...basePlaylist,
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'https://stalker.example.test',
        } as PlaylistMeta;

        expect(actionIds(playlist, false)).toEqual([
            'playlist-info',
            'account-info',
            'remove',
        ]);
    });
});

describe('buildDashboardContinueWatchingActions', () => {
    const actionIds = (options: {
        canResume: boolean;
        canMarkWatched: boolean;
    }) =>
        buildDashboardContinueWatchingActions(options).map(
            (action) => action.id
        );

    it('exposes resume, mark-watched, and remove for a resumable series', () => {
        expect(actionIds({ canResume: true, canMarkWatched: true })).toEqual([
            'resume',
            'mark-watched',
            'remove-from-history',
        ]);
    });

    it('keeps only remove when the card has no resumable or markable position', () => {
        const actions = buildDashboardContinueWatchingActions({
            canResume: false,
            canMarkWatched: false,
        });

        expect(actions.map((action) => action.id)).toEqual([
            'remove-from-history',
        ]);
        // Sole entry → no leading separator above it.
        expect(actions[0].separatorBefore).toBe(false);
        expect(actions[0].destructive).toBe(true);
    });

    it('separates the destructive remove entry from the content actions', () => {
        const actions = buildDashboardContinueWatchingActions({
            canResume: false,
            canMarkWatched: true,
        });

        expect(actions.map((action) => action.id)).toEqual([
            'mark-watched',
            'remove-from-history',
        ]);
        expect(actions[1].separatorBefore).toBe(true);
    });
});

describe('buildDashboardRecentLiveActions', () => {
    it('opens in the source, toggles the favorite, then removes', () => {
        const actions = buildDashboardRecentLiveActions({
            openInSourceName: 'Demo TV',
            isFavorite: false,
        });

        expect(actions.map((action) => action.id)).toEqual([
            'open-in-source',
            'toggle-favorite',
            'remove-from-history',
        ]);
        expect(actions[0]).toMatchObject({
            labelKey: 'PORTALS.VIEW_IN_PORTAL_TOOLTIP',
            labelParams: { name: 'Demo TV' },
        });
        expect(actions[1]).toMatchObject({
            labelKey: 'CHANNELS.ADD_FAVORITE',
            icon: 'favorite_border',
        });
        expect(actions[2]).toMatchObject({
            labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
            destructive: true,
            separatorBefore: true,
        });
    });

    it('offers removal from favorites for a favorite channel', () => {
        const [, favorite] = buildDashboardRecentLiveActions({
            openInSourceName: 'Demo TV',
            isFavorite: true,
        });

        expect(favorite).toMatchObject({
            labelKey: 'CHANNELS.REMOVE_FAVORITE',
            icon: 'favorite',
        });
    });

    it('leaves out "Open in" when the channel cannot be located', () => {
        expect(
            buildDashboardRecentLiveActions({
                openInSourceName: null,
                isFavorite: false,
            }).map((action) => action.id)
        ).toEqual(['toggle-favorite', 'remove-from-history']);
    });
});

describe('resolveDashboardHeroArtwork', () => {
    const item = {
        posterUrl: 'https://images.example.test/poster.jpg',
        backdropUrl: 'https://images.example.test/backdrop.jpg',
    };

    it('uses the explicit backdrop when both hero images are available', () => {
        expect(resolveDashboardHeroArtwork(item, {})).toMatchObject({
            backdropUrl: item.backdropUrl,
            backdropSource: 'backdrop',
            hasBackdrop: true,
            posterUrl: item.posterUrl,
        });
    });

    it('retains the saved backdrop when the recovered one is missing or failed', () => {
        const backdropUrl =
            'https://image.tmdb.org/t/p/w1280/synthetic-saved.jpg';
        const recovered =
            'https://image.tmdb.org/t/p/w1280/synthetic-recovered.jpg';
        expect(
            resolveDashboardHeroArtwork(
                { backdropUrl, recoveredBackdropUrl: null },
                {}
            ).backdropUrl
        ).toBe(backdropUrl);
        expect(
            resolveDashboardHeroArtwork(
                { backdropUrl, recoveredBackdropUrl: recovered },
                { [recovered]: true }
            ).backdropUrl
        ).toBe(backdropUrl);
    });

    it('falls back from a failed backdrop to the poster cover', () => {
        expect(
            resolveDashboardHeroArtwork(item, {
                [item.backdropUrl]: true,
            })
        ).toMatchObject({
            backdropUrl: item.posterUrl,
            backdropSource: 'poster',
            hasBackdrop: false,
            posterUrl: item.posterUrl,
        });
    });

    // The stylesheet paints the no-artwork gradient from the slide's hue.
    it('reports no artwork when backdrop and poster both fail', () => {
        const artwork = resolveDashboardHeroArtwork(item, {
            [item.backdropUrl]: true,
            [item.posterUrl]: true,
        });

        expect(artwork).toMatchObject({
            backdropSource: 'fallback',
            hasBackdrop: false,
            posterUrl: undefined,
            backdropUrl: undefined,
        });
    });
});

describe('EPG enrichment helpers', () => {
    // `startTimestamp`/`stopTimestamp` are unix SECONDS, as everywhere else
    // in the app; the helpers scale them to the millisecond clock they get.
    const START_S = Math.floor(Date.UTC(2026, 4, 19, 12, 0, 0) / 1000);
    const STOP_S = Math.floor(Date.UTC(2026, 4, 19, 12, 30, 0) / 1000);
    const baseProgram = (overrides: Partial<EpgProgram> = {}): EpgProgram =>
        ({
            title: 'Tagesschau',
            desc: null,
            start: '2026-05-19T12:00:00.000Z',
            stop: '2026-05-19T12:30:00.000Z',
            startTimestamp: START_S,
            stopTimestamp: STOP_S,
            ...overrides,
        }) as EpgProgram;

    describe('formatEpgTimeRange', () => {
        it('formats a start–stop window using the locale-independent HH:MM range', () => {
            const range = formatEpgTimeRange(baseProgram());
            // Format is HH:MM – HH:MM (en dash), in the test runner's local
            // timezone — assert structure, not exact hours.
            expect(range).toMatch(/^\d{2}:\d{2} – \d{2}:\d{2}$/);
        });

        it('returns null when either timestamp is missing or unparseable', () => {
            expect(
                formatEpgTimeRange(
                    baseProgram({
                        start: 'not-a-date',
                        startTimestamp: null,
                    })
                )
            ).toBeNull();

            expect(
                formatEpgTimeRange(
                    baseProgram({
                        stop: '',
                        stopTimestamp: null,
                    })
                )
            ).toBeNull();
        });
    });

    describe('calcEpgProgress', () => {
        const program = baseProgram();
        const start = START_S * 1000;
        const stop = STOP_S * 1000;

        it('returns 0 at the start of the window', () => {
            expect(calcEpgProgress(program, start)).toBe(0);
        });

        it('returns 100 at the end of the window', () => {
            expect(calcEpgProgress(program, stop)).toBe(100);
        });

        it('clamps below 0 and above 100 for out-of-window times', () => {
            expect(calcEpgProgress(program, start - 60_000)).toBe(0);
            expect(calcEpgProgress(program, stop + 60_000)).toBe(100);
        });

        it('interpolates linearly across the window', () => {
            const mid = start + (stop - start) / 2;
            expect(calcEpgProgress(program, mid)).toBeCloseTo(50, 5);
        });

        it('returns null when the window is zero-length or inverted', () => {
            expect(
                calcEpgProgress(
                    baseProgram({ stopTimestamp: START_S }),
                    start + 10
                )
            ).toBeNull();
            expect(
                calcEpgProgress(
                    baseProgram({ stopTimestamp: START_S - 1 }),
                    start
                )
            ).toBeNull();
        });
    });

    describe('buildDashboardLiveEpgDetails', () => {
        it('builds the current programme details used by the live hero banner', () => {
            const program = baseProgram({ title: 'Market Open' });
            const start = START_S * 1000;
            const stop = STOP_S * 1000;
            const now = start + (stop - start) / 4;

            expect(buildDashboardLiveEpgDetails(program, now)).toMatchObject({
                nowPlayingTitle: 'Market Open',
                nowPlayingTimeRange: expect.stringMatching(
                    /^\d{2}:\d{2} – \d{2}:\d{2}$/
                ),
                nowPlayingProgress: 25,
            });
        });

        it('adds the synopsis and category only when the guide has them', () => {
            const now = START_S * 1000;

            expect(
                buildDashboardLiveEpgDetails(
                    baseProgram({
                        desc: '  Live from Moscow.  ',
                        category: 'Sport',
                    }),
                    now
                )
            ).toMatchObject({
                nowPlayingDescription: 'Live from Moscow.',
                nowPlayingCategory: 'Sport',
            });

            const bare = buildDashboardLiveEpgDetails(
                baseProgram({ desc: ' ', category: null }),
                now
            );
            expect(bare).not.toHaveProperty('nowPlayingDescription');
            expect(bare).not.toHaveProperty('nowPlayingCategory');
        });
    });
});

describe('Continue watching helpers', () => {
    it('keeps live TV out of the Continue Watching rail', () => {
        expect(isContinueWatchingRecentItem({ type: 'movie' })).toBe(true);
        expect(isContinueWatchingRecentItem({ type: 'series' })).toBe(true);
        expect(isContinueWatchingRecentItem({ type: 'live' })).toBe(false);
    });
});

describe('Live rail helpers', () => {
    const channelCard = (
        overrides: Partial<DashboardRailCard> = {}
    ): DashboardRailCard => ({
        id: 'card-1',
        title: 'Display Channel',
        subtitle: 'M3U · Live',
        icon: 'live_tv',
        contentType: 'live',
        link: ['/workspace', 'playlists', 'm3u-1'],
        ...overrides,
    });

    const guideA = ['https://a.example/guide.xml'];
    const guideB = ['https://b.example/guide.xml'];
    const scopeFor =
        (byPlaylist: Record<string, string[]>) => (card: DashboardRailCard) =>
            byPlaylist[card.epgPlaylistId ?? ''] ?? [];

    it('uses explicit EPG lookup keys before falling back to card titles', () => {
        const groups = buildLiveEpgLookupGroups(
            [
                channelCard({
                    title: 'Das Erste HD',
                    epgLookupKey: 'ard.de',
                }),
                channelCard({
                    id: 'card-2',
                    title: 'Das Erste HD',
                    epgLookupKey: 'ard.de',
                }),
                channelCard({
                    id: 'card-3',
                    title: 'Fallback News',
                }),
            ],
            () => []
        );

        expect(groups).toHaveLength(2);
        // 'ard.de' carries an explicit key, 'Fallback News' falls back to its
        // title — different any-source eligibility, so different groups.
        expect(groups[0].lookupKeys).toEqual(['ard.de']);
        expect(groups[0].anySourceFallback).toBe(true);
        expect(groups[1].lookupKeys).toEqual(['Fallback News']);
        expect(groups[1].anySourceFallback).toBe(false);
        expect(groups[0].sourceUrls).toEqual([]);
    });

    it('asks each XMLTV source scope separately and shares one lookup between playlists on the same guide', () => {
        const groups = buildLiveEpgLookupGroups(
            [
                channelCard({ epgLookupKey: 'ard.de', epgPlaylistId: 'a' }),
                channelCard({
                    id: 'card-2',
                    epgLookupKey: 'ard.de',
                    epgPlaylistId: 'b',
                }),
                // Same guide as playlist a: one question, shared answer.
                channelCard({
                    id: 'card-3',
                    epgLookupKey: 'zdf.de',
                    epgPlaylistId: 'a2',
                }),
                // No guide of its own: answered from Settings.
                channelCard({
                    id: 'card-4',
                    epgLookupKey: 'cnn.us',
                    epgPlaylistId: 'portal',
                }),
            ],
            scopeFor({ a: guideA, a2: guideA, b: guideB })
        );

        expect(
            groups.map((group) => [group.sourceUrls, group.lookupKeys])
        ).toEqual([
            [guideA, ['ard.de', 'zdf.de']],
            [guideB, ['ard.de']],
            [[], ['cnn.us']],
        ]);
    });

    it('never widens a portal card to every guide: its key is only a title', () => {
        const groups = buildLiveEpgLookupGroups(
            [
                // M3U: a real XMLTV key from the playlist.
                channelCard({ epgLookupKey: 'ard.de', epgPlaylistId: 'm3u' }),
                // Xtream/Stalker: no key at all, so the title stands in.
                channelCard({
                    id: 'card-2',
                    title: 'Das Erste HD',
                    epgPlaylistId: 'portal',
                }),
            ],
            () => []
        );

        expect(
            groups.map((group) => [group.lookupKeys, group.anySourceFallback])
        ).toEqual([
            [['ard.de'], true],
            [['Das Erste HD'], false],
        ]);
    });

    it('reads EPG programs by explicit lookup key instead of display title', () => {
        const program = { title: 'Tagesschau' } as EpgProgram;
        const wrongProgram = { title: 'Wrong channel' } as EpgProgram;
        const card = channelCard({
            title: 'Das Erste HD',
            epgLookupKey: 'ard.de',
        });

        expect(
            getLiveEpgProgramForCard(
                card,
                new Map<string, EpgProgram | null>([
                    [liveEpgProgramKey('', 'Das Erste HD'), wrongProgram],
                    [liveEpgProgramKey('', 'ard.de'), program],
                ]),
                ''
            )
        ).toBe(program);
    });

    it('never hands a card the programme another playlist resolved for the same XMLTV id', () => {
        // `ard.de` is unique inside a guide, not across imports.
        const fromGuideA = { title: 'Guide A bulletin' } as EpgProgram;
        const fromGuideB = { title: 'Guide B bulletin' } as EpgProgram;
        const epgMap = new Map<string, EpgProgram | null>([
            [
                liveEpgProgramKey(liveEpgScopeKey(guideA, true), 'ard.de'),
                fromGuideA,
            ],
            [
                liveEpgProgramKey(liveEpgScopeKey(guideB, true), 'ard.de'),
                fromGuideB,
            ],
        ]);

        expect(
            getLiveEpgProgramForCard(
                channelCard({ epgLookupKey: 'ard.de', epgPlaylistId: 'a' }),
                epgMap,
                liveEpgScopeKey(guideA, true)
            )
        ).toBe(fromGuideA);
        expect(
            getLiveEpgProgramForCard(
                channelCard({ epgLookupKey: 'ard.de', epgPlaylistId: 'b' }),
                epgMap,
                liveEpgScopeKey(guideB, true)
            )
        ).toBe(fromGuideB);
        // A scope with no answer stays empty instead of borrowing one.
        expect(
            getLiveEpgProgramForCard(
                channelCard({ epgLookupKey: 'ard.de' }),
                epgMap,
                ''
            )
        ).toBeNull();
    });

    it('treats the same URL set as one scope whatever its order or duplicates', () => {
        expect(liveEpgScopeKey(['b', 'a'], true)).toBe(
            liveEpgScopeKey(['a', 'b', 'a'], true)
        );
        expect(liveEpgScopeKey(['a'], true)).not.toBe(
            liveEpgScopeKey(['a', 'b'], true)
        );
        // A portal card and a guide-less M3U card both resolve against
        // Settings, but their answers must not be interchangeable.
        expect(liveEpgScopeKey([], true)).not.toBe(liveEpgScopeKey([], false));
    });

    it('uses honest, semantically named title keys for favorite and recent live rails', () => {
        expect(liveRailTitleKeyForSource('favorites')).toBe(
            'WORKSPACE.DASHBOARD.LIVE_FAVORITES'
        );
        expect(liveRailTitleKeyForSource('recent')).toBe(
            'WORKSPACE.DASHBOARD.RECENTLY_WATCHED_LIVE_TV'
        );
    });

    it('builds collection view state for dashboard rail see-all links', () => {
        expect(buildDashboardCollectionViewState('movie')).toEqual({
            [COLLECTION_VIEW_STATE_KEY]: {
                selectedContentType: 'movie',
            },
        });
        expect(buildDashboardCollectionViewState('series')).toEqual({
            [COLLECTION_VIEW_STATE_KEY]: {
                selectedContentType: 'series',
            },
        });
    });

    it('builds see-all state from the first card content type in mixed rails', () => {
        expect(
            buildDashboardRailSeeAllState([
                channelCard({ contentType: 'live' }),
                channelCard({
                    id: 'movie-card',
                    title: 'Movie',
                    contentType: 'movie',
                }),
            ])
        ).toEqual({
            [COLLECTION_VIEW_STATE_KEY]: {
                selectedContentType: 'live',
            },
        });
        expect(
            buildDashboardRailSeeAllState([
                channelCard({
                    id: 'series-card',
                    title: 'Series',
                    contentType: 'series',
                }),
            ])
        ).toEqual({
            [COLLECTION_VIEW_STATE_KEY]: {
                selectedContentType: 'series',
            },
        });
    });

    it('builds a stable playback-position reload key from VOD and series items only', () => {
        const first = buildPlaybackPositionReloadKey([
            { playlist_id: 'b', xtream_id: 20, type: 'series' },
            { playlist_id: 'live', xtream_id: 'stream-url', type: 'live' },
            { playlist_id: 'a', xtream_id: 10, type: 'movie' },
        ]);
        const second = buildPlaybackPositionReloadKey([
            { playlist_id: 'a', xtream_id: 10, type: 'movie' },
            { playlist_id: 'b', xtream_id: 20, type: 'series' },
        ]);

        expect(first).toBe(second);
        expect(first).toBe('a::movie::10|b::series::20');
    });

    it('omits disabled live rails from live EPG lookup sources', () => {
        const favorite = channelCard({
            id: 'favorite',
            epgLookupKey: 'favorite',
        });
        const recent = channelCard({ id: 'recent', epgLookupKey: 'recent' });

        expect(
            buildLiveEpgCardsForEnabledRails(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    liveFavorites: false,
                },
                [favorite],
                [recent]
            ).map((card) => card.id)
        ).toEqual(['recent']);
        expect(
            buildLiveEpgCardsForEnabledRails(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    liveFavorites: false,
                    recentlyWatchedLive: false,
                },
                [favorite],
                [recent]
            )
        ).toEqual([]);
    });
});

describe('recent content skeleton helper', () => {
    it('shows the loading skeleton for Continue Watching when recently watched live is disabled', () => {
        expect(
            shouldShowRecentContentSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    recentlyWatchedLive: false,
                },
                {
                    continueWatchingCount: 0,
                    continueWatchingLoading: true,
                    recentLiveCount: 0,
                    globalRecentLoading: true,
                }
            )
        ).toBe(true);
    });

    it('shows the loading skeleton for recently watched live when Continue Watching is disabled', () => {
        expect(
            shouldShowRecentContentSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    continueWatching: false,
                },
                {
                    continueWatchingCount: 0,
                    continueWatchingLoading: true,
                    recentLiveCount: 0,
                    globalRecentLoading: true,
                }
            )
        ).toBe(true);
    });

    it('keeps the Continue Watching skeleton while playback positions load after the history', () => {
        const waitingForPositions = {
            continueWatchingCount: 0,
            continueWatchingLoading: true,
            recentLiveCount: 0,
            globalRecentLoading: false,
        };

        expect(
            shouldShowRecentContentSkeleton(
                DEFAULT_DASHBOARD_RAILS_SETTINGS,
                waitingForPositions
            )
        ).toBe(true);
        // The live rail only waits for the history itself.
        expect(
            shouldShowRecentContentSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    continueWatching: false,
                },
                waitingForPositions
            )
        ).toBe(false);
    });

    it('hides the loading skeleton when no enabled recent rail is waiting for data', () => {
        expect(
            shouldShowRecentContentSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    continueWatching: false,
                    recentlyWatchedLive: false,
                },
                {
                    continueWatchingCount: 0,
                    continueWatchingLoading: true,
                    recentLiveCount: 0,
                    globalRecentLoading: true,
                }
            )
        ).toBe(false);

        expect(
            shouldShowRecentContentSkeleton(DEFAULT_DASHBOARD_RAILS_SETTINGS, {
                continueWatchingCount: 1,
                continueWatchingLoading: true,
                recentLiveCount: 1,
                globalRecentLoading: true,
            })
        ).toBe(false);

        expect(
            shouldShowRecentContentSkeleton(DEFAULT_DASHBOARD_RAILS_SETTINGS, {
                continueWatchingCount: 0,
                continueWatchingLoading: false,
                recentLiveCount: 0,
                globalRecentLoading: false,
            })
        ).toBe(false);
    });

    it('draws posters while Continue Watching is the rail still loading, channel cards otherwise', () => {
        const loading = {
            continueWatchingCount: 0,
            continueWatchingLoading: true,
            recentLiveCount: 0,
            globalRecentLoading: true,
        };

        expect(
            recentContentSkeletonLayout(
                DEFAULT_DASHBOARD_RAILS_SETTINGS,
                loading
            )
        ).toBe('cover');
        expect(
            recentContentSkeletonLayout(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    continueWatching: false,
                },
                loading
            )
        ).toBe('channel');
        // Continue Watching already shows cards; only the live history waits.
        expect(
            recentContentSkeletonLayout(DEFAULT_DASHBOARD_RAILS_SETTINGS, {
                ...loading,
                continueWatchingCount: 2,
            })
        ).toBe('channel');
    });
});

describe('live favorites skeleton helper', () => {
    it('shows the skeleton while initial global favorites are still loading', () => {
        expect(
            shouldShowLiveFavoritesSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    liveFavorites: true,
                },
                { globalFavoritesLoading: true }
            )
        ).toBe(true);
    });

    it('hides the skeleton when live favorites are disabled or loading is complete', () => {
        expect(
            shouldShowLiveFavoritesSkeleton(
                {
                    ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                    liveFavorites: false,
                },
                { globalFavoritesLoading: true }
            )
        ).toBe(false);

        expect(
            shouldShowLiveFavoritesSkeleton(DEFAULT_DASHBOARD_RAILS_SETTINGS, {
                globalFavoritesLoading: false,
            })
        ).toBe(false);
    });
});

describe('playback-position helpers', () => {
    describe('playbackProgressPercent', () => {
        it('returns null when there is no position or no duration', () => {
            expect(playbackProgressPercent(null)).toBeNull();
            expect(
                playbackProgressPercent({ positionSeconds: 300 })
            ).toBeNull();
            expect(
                playbackProgressPercent({
                    positionSeconds: 300,
                    durationSeconds: 0,
                })
            ).toBeNull();
        });

        it('returns the integer percent watched, clamped to [0, 100]', () => {
            expect(
                playbackProgressPercent({
                    positionSeconds: 0,
                    durationSeconds: 6000,
                })
            ).toBe(0);
            expect(
                playbackProgressPercent({
                    positionSeconds: 3000,
                    durationSeconds: 6000,
                })
            ).toBe(50);
            expect(
                playbackProgressPercent({
                    positionSeconds: 6000,
                    durationSeconds: 6000,
                })
            ).toBe(100);
            // Past-end resume is clamped, not negative.
            expect(
                playbackProgressPercent({
                    positionSeconds: 7000,
                    durationSeconds: 6000,
                })
            ).toBe(100);
            // Floor rounding — 99.97% stays at 99% to avoid the "watched
            // completely" optical illusion when 1 second remains.
            expect(
                playbackProgressPercent({
                    positionSeconds: 5998.5,
                    durationSeconds: 6000,
                })
            ).toBe(99);
        });
    });

    describe('formatRemainingLabel', () => {
        it('returns null without a usable position/duration', () => {
            expect(formatRemainingLabel(null)).toBeNull();
            expect(formatRemainingLabel({ positionSeconds: 100 })).toBeNull();
            expect(
                formatRemainingLabel({
                    positionSeconds: 100,
                    durationSeconds: -1,
                })
            ).toBeNull();
        });

        it('returns translation keys and params for sub-minute, minute, and hour-spanning remainders', () => {
            expect(
                formatRemainingLabel({
                    positionSeconds: 5970,
                    durationSeconds: 6000,
                })
            ).toEqual({
                key: 'WORKSPACE.DASHBOARD.REMAINING_SECONDS',
                params: { seconds: 30 },
            });
            expect(
                formatRemainingLabel({
                    positionSeconds: 0,
                    durationSeconds: 1800,
                })
            ).toEqual({
                key: 'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
                params: { minutes: 30 },
            });
            expect(
                formatRemainingLabel({
                    positionSeconds: 0,
                    durationSeconds: 3600,
                })
            ).toEqual({
                key: 'WORKSPACE.DASHBOARD.REMAINING_HOURS',
                params: { hours: 1 },
            });
            expect(
                formatRemainingLabel({
                    positionSeconds: 600,
                    durationSeconds: 6840,
                })
            ).toEqual({
                key: 'WORKSPACE.DASHBOARD.REMAINING_HOURS_MINUTES',
                params: { hours: 1, minutes: 44 },
            });
        });

        it('clamps below zero to the translated zero-seconds state', () => {
            expect(
                formatRemainingLabel({
                    positionSeconds: 7000,
                    durationSeconds: 6000,
                })
            ).toEqual({
                key: 'WORKSPACE.DASHBOARD.REMAINING_SECONDS',
                params: { seconds: 0 },
            });
        });
    });
});

describe('Recent rail availability projection', () => {
    it.each(['missing', 'unknown'] as const)(
        'preserves %s before EPG lookup and cached programme display',
        (catalogStatus) => {
            const component = Object.create(
                WorkspaceDashboardRailsComponent.prototype
            ) as {
                data: object;
                channelFrame: () => null;
                toRecentCard: (item: GlobalRecentItem) => DashboardRailCard;
            };
            component.channelFrame = () => null;
            component.data = {
                getPlaybackPositionForItem: () => null,
                getRecentItemLink: () => null,
                getRecentItemDetailNavigationState: () => undefined,
                isRecentLiveItemFavorite: () => false,
            };
            const projected = component.toRecentCard({
                id: 1,
                title: 'Retained live',
                type: 'live',
                source: 'xtream',
                playlist_id: 'p',
                viewed_at: '2026-10-15',
                epg_lookup_key: 'channel',
                catalogStatus,
            } as GlobalRecentItem);
            expect(projected.catalogStatus).toBe(catalogStatus);
            expect(
                buildLiveEpgLookupGroups([projected], () => [
                    'https://guide.invalid',
                ])
            ).toEqual([]);
            expect(
                getLiveEpgProgramForCard(
                    projected,
                    new Map([
                        [
                            liveEpgProgramKey('scope', 'channel'),
                            { title: 'Cached show' } as EpgProgram,
                        ],
                    ]),
                    'scope'
                )
            ).toBeNull();
        }
    );
});

describe('Recently watched live TV removal', () => {
    const liveItem = (id: number, title: string) =>
        ({
            id,
            title,
            type: 'live',
            source: 'xtream',
            playlist_id: 'p',
            viewed_at: '2026-12-20',
        }) as GlobalRecentItem;

    const createComponent = (
        items: GlobalRecentItem[],
        remove: jest.Mock = jest.fn().mockResolvedValue(undefined),
        toggle: jest.Mock = jest.fn().mockResolvedValue(undefined)
    ) => {
        const component = Object.create(
            WorkspaceDashboardRailsComponent.prototype
        ) as {
            data: object;
            notifications: { error: jest.Mock };
            router: { navigate: jest.Mock };
            translate: { instant: (key: string) => string };
            channelFrame: () => null;
            toRecentCard: (item: GlobalRecentItem) => DashboardRailCard;
            onRecentLiveActionSelected: (selection: {
                card: DashboardRailCard;
                action: { id: string; labelKey: string; icon: string };
            }) => void;
        };
        component.data = {
            globalRecentLiveItems: () => items,
            removeGlobalRecentItem: remove,
            toggleRecentLiveFavorite: toggle,
            isRecentLiveItemFavorite: () => false,
            getPlaybackPositionForItem: () => null,
            getRecentItemLink: () => ['/workspace'],
            getRecentItemDetailNavigationState: () => undefined,
        };
        component.notifications = { error: jest.fn() };
        component.router = { navigate: jest.fn().mockResolvedValue(true) };
        component.translate = { instant: (key: string) => key };
        component.channelFrame = () => null;
        return { component, remove, toggle };
    };

    const removeAction = {
        id: 'remove-from-history',
        labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        icon: 'delete',
    };

    it('gives live recent cards the open, favorite and remove menu', () => {
        const { component } = createComponent([]);
        const card = component.toRecentCard({
            ...liveItem(1, 'Channel A'),
            xtream_id: 101,
            playlist_name: 'Demo TV',
        });

        expect(card.actions?.map((action) => action.id)).toEqual([
            'open-in-source',
            'toggle-favorite',
            'remove-from-history',
        ]);
        expect(card.actions?.[0].labelParams).toEqual({ name: 'Demo TV' });
    });

    it('opens the channel in its own source', () => {
        const item = {
            ...liveItem(1, 'Channel A'),
            xtream_id: 101,
            playlist_name: 'Demo TV',
        };
        const { component } = createComponent([item]);
        const card = component.toRecentCard(item);

        component.onRecentLiveActionSelected({
            card,
            action: card.actions![0],
        });

        expect(component.router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'p', 'live'],
            expect.objectContaining({ state: expect.any(Object) })
        );
    });

    it('toggles the favorite of the picked channel', () => {
        const items = [liveItem(1, 'Channel A')];
        const { component, toggle } = createComponent(items);
        const card = component.toRecentCard(items[0]);

        component.onRecentLiveActionSelected({
            card,
            action: { id: 'toggle-favorite', labelKey: 'X', icon: 'favorite' },
        });

        expect(toggle).toHaveBeenCalledWith(items[0]);
    });

    it('removes the channel whose card was picked', async () => {
        const items = [liveItem(1, 'Channel A'), liveItem(2, 'Channel B')];
        const { component, remove } = createComponent(items);
        const card = component.toRecentCard(items[1]);

        component.onRecentLiveActionSelected({ card, action: removeAction });

        expect(remove).toHaveBeenCalledWith(items[1]);
    });

    it('ignores other actions and cards that are no longer in history', () => {
        const items = [liveItem(1, 'Channel A')];
        const { component, remove } = createComponent(items);
        const card = component.toRecentCard(items[0]);

        component.onRecentLiveActionSelected({
            card,
            action: { id: 'resume', labelKey: 'X', icon: 'play_arrow' },
        });
        component.onRecentLiveActionSelected({
            card: component.toRecentCard(liveItem(9, 'Gone')),
            action: removeAction,
        });

        expect(remove).not.toHaveBeenCalled();
    });

    it('tells the user when the removal could not be saved', async () => {
        const items = [liveItem(1, 'Channel A')];
        const { component } = createComponent(
            items,
            jest.fn().mockRejectedValue(new Error('write failed'))
        );

        component.onRecentLiveActionSelected({
            card: component.toRecentCard(items[0]),
            action: removeAction,
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(component.notifications.error).toHaveBeenCalledWith(
            'WORKSPACE.DASHBOARD.ACTION_FAILED'
        );
    });
});
