import { signal, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    TMDB_IMAGE_BASE_URL,
    TmdbEnrichmentService,
    TmdbRuntimeService,
    type TmdbMatchChoice,
} from '@iptvnator/shared/tmdb-runtime';
import { EMPTY, Subject } from 'rxjs';
import { isPortalPlaybackWatched } from '@iptvnator/portal/shared/util';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type {
    PlaybackPositionData,
    PortalActivityItem,
    PortalAddedItem,
    PortalFavoriteItem,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardHeroTmdbService,
    type DashboardHeroTmdbExtras,
} from './dashboard-hero-tmdb.service';
import {
    DASHBOARD_HERO_LIVE_ANSWER_WAIT_MS,
    DashboardHeroSlidesPresenter,
} from './dashboard-hero-slides.presenter';
import type { DashboardHeroLiveCandidate } from './dashboard-hero-slides.utils';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import type { DashboardLiveEpgDetails } from './dashboard-live-epg.utils';

const series: PortalRecentItem = {
    id: 1,
    title: 'Synthetic Series Beta',
    type: 'movie',
    watch_kind: 'series',
    source: 'stalker',
    playlist_id: 'p1',
    playlist_name: 'Synthetic portal',
    category_id: '1',
    xtream_id: 11,
    poster_url: 'https://images.example.test/pharma-poster.jpg',
    viewed_at: '2026-09-02',
};
const watchedMovie: PortalRecentItem = {
    ...series,
    id: 2,
    title: 'Finished Film',
    watch_kind: 'movie',
    xtream_id: 12,
    viewed_at: '2026-09-01',
};
const channel: PortalFavoriteItem = {
    id: 3,
    title: 'Synthetic Sports',
    type: 'live',
    source: 'xtream',
    playlist_id: 'p2',
    category_id: '5',
    xtream_id: 33,
    poster_url: 'https://images.example.test/match-logo.png',
    added_at: '2026-08-01',
};
const favoriteFilm: PortalFavoriteItem = {
    id: 4,
    title: 'Synthetic Film Gamma',
    type: 'series',
    source: 'xtream',
    playlist_id: 'p2',
    playlist_name: 'http://user:secret@4kgood.org:8080',
    category_id: '9',
    xtream_id: 44,
    release_year: 2023,
    added_at: '2026-08-02',
};
const import1: PortalAddedItem = {
    id: 5,
    title: 'Parallel Stories',
    type: 'movie',
    source: 'xtream',
    playlist_id: 'p3',
    category_id: '2',
    xtream_id: 55,
    backdrop_url: 'https://images.example.test/parallel-wide.jpg',
    added_at: '2026-09-03',
};

const onAir: DashboardLiveEpgDetails = {
    nowPlayingTitle: 'Football: farewell match',
    nowPlayingTimeRange: '18:50 – 20:55',
    nowPlayingProgress: 35,
    nowPlayingDescription: 'Live from Moscow.',
    nowPlayingCategory: 'Sport',
};

describe('DashboardHeroSlidesPresenter', () => {
    let recentItems: ReturnType<typeof signal<PortalRecentItem[]>>;
    let favorites: ReturnType<typeof signal<PortalFavoriteItem[]>>;
    let addedItems: ReturnType<typeof signal<PortalAddedItem[]>>;
    let candidates: ReturnType<typeof signal<DashboardHeroLiveCandidate[]>>;
    let liveDetails: jest.Mock;
    let tmdbEnabled: ReturnType<typeof signal<boolean>>;
    let tmdbChoice: ReturnType<typeof signal<TmdbMatchChoice | null>>;
    let tmdbLanguage: ReturnType<typeof signal<string>>;
    let getExtras: jest.Mock;
    let getSeriesInfo: jest.Mock;
    let recentLoading: ReturnType<typeof signal<boolean>>;
    let favoritesLoading: ReturnType<typeof signal<boolean>>;
    let addedLoading: ReturnType<typeof signal<boolean>>;
    let liveAwaiting: ReturnType<typeof signal<boolean>>;
    let positionsSettled: ReturnType<typeof signal<boolean>>;
    const positions = new Map<string | number, PlaybackPositionData>([
        [
            1,
            {
                contentXtreamId: 111,
                contentType: 'episode',
                seriesXtreamId: 11,
                seasonNumber: 1,
                episodeNumber: 3,
                positionSeconds: 600,
                durationSeconds: 1800,
            },
        ],
        [
            2,
            {
                contentXtreamId: 12,
                contentType: 'vod',
                positionSeconds: 5900,
                durationSeconds: 6000,
            },
        ],
    ]);

    function create(
        tmdbProviders: Provider[] = [
            {
                provide: DashboardHeroTmdbService,
                useValue: {
                    isEnabled: () => tmdbEnabled(),
                    choiceFor: () => tmdbChoice(),
                    keyFor: (item: PortalActivityItem) =>
                        `${tmdbLanguage()}//${item.title}`,
                    getExtras,
                    recoveredExtrasFor: () => undefined,
                    favoriteRecoveryFor: () => undefined,
                },
            },
        ]
    ): DashboardHeroSlidesPresenter {
        TestBed.configureTestingModule({
            providers: [
                DashboardHeroSlidesPresenter,
                { provide: XtreamApiService, useValue: { getSeriesInfo } },
                {
                    provide: TmdbRuntimeService,
                    useValue: { apiKey: () => 'synthetic-key' },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        playlists: () => [
                            {
                                _id: import1.playlist_id,
                                serverUrl: 'https://portal.example.test',
                                username: 'synthetic',
                                password: 'synthetic',
                            },
                        ],
                        globalRecentLoading: () => recentLoading(),
                        globalFavoritesLoading: () => favoritesLoading(),
                        xtreamRecentlyAddedLoading: () => addedLoading(),
                        globalRecentItems: recentItems,
                        globalRecentVodItems: () =>
                            recentItems().filter((i) => i.type !== 'live'),
                        continueWatchingSettled: () => positionsSettled(),
                        continueWatchingItems: () =>
                            positionsSettled()
                                ? recentItems().filter(
                                      (i) =>
                                          i.type !== 'live' &&
                                          !isPortalPlaybackWatched(
                                              positions.get(i.id) ?? null
                                          )
                                  )
                                : [],
                        globalFavoriteItems: favorites,
                        xtreamRecentlyAddedItems: addedItems,
                        getPlaybackPositionForItem: (
                            item: PortalActivityItem
                        ) => positions.get(item.id) ?? null,
                        getRecentItemLink: (item: PortalActivityItem) => [
                            '/recent',
                            String(item.id),
                        ],
                        getRecentItemNavigationState: () => ({ resume: true }),
                        getRecentItemDetailNavigationState: () => ({
                            resume: false,
                        }),
                        getRecentItemResumeNavigation: (
                            item: PortalActivityItem
                        ) => (item.id === 1 ? { link: [], state: {} } : null),
                        getGlobalFavoriteLink: (item: PortalActivityItem) => [
                            '/favorite',
                            String(item.id),
                        ],
                        getGlobalFavoriteNavigationState: () => ({ fav: true }),
                        getRecentlyAddedLink: (item: PortalActivityItem) => [
                            '/added',
                            String(item.id),
                        ],
                        getRecentlyAddedNavigationState: () => ({
                            added: true,
                        }),
                    },
                },
                {
                    provide: DashboardLiveEpgPresenter,
                    useValue: {
                        heroLiveCandidates: candidates,
                        heroDetailsFor: liveDetails,
                        heroLiveAwaitingFirstAnswer: () => liveAwaiting(),
                    },
                },
                ...tmdbProviders,
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                    },
                },
            ],
        });
        return TestBed.inject(DashboardHeroSlidesPresenter);
    }

    beforeEach(() => {
        recentItems = signal([series, watchedMovie]);
        favorites = signal([channel, favoriteFilm]);
        addedItems = signal([import1]);
        candidates = signal([{ origin: 'favorite', item: channel }]);
        liveDetails = jest.fn(() => onAir);
        tmdbEnabled = signal(false);
        tmdbChoice = signal(null);
        tmdbLanguage = signal('en-US');
        getExtras = jest.fn().mockResolvedValue(null);
        getSeriesInfo = jest.fn();
        recentLoading = signal(false);
        favoritesLoading = signal(false);
        addedLoading = signal(false);
        liveAwaiting = signal(false);
        positionsSettled = signal(true);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('leaves unavailable saved films in the collection rather than promoting them to a playable hero', () => {
        favorites.set([{ ...favoriteFilm, catalogStatus: 'missing' }]);
        expect(
            create()
                .slides()
                .some((slide) => slide.kind === 'favorite')
        ).toBe(false);
    });

    it.each([false, true])(
        'excludes unavailable history from resume and fallback hero inputs (watched: %s)',
        (watched) => {
            recentItems.set([
                {
                    ...(watched ? watchedMovie : series),
                    source: 'xtream',
                    catalogStatus: 'missing',
                },
            ]);
            favorites.set([]);
            addedItems.set([]);
            candidates.set([]);
            tmdbEnabled.set(true);
            const presenter = create();
            TestBed.tick();
            expect(presenter.slides()).toEqual([]);
            expect(getExtras).not.toHaveBeenCalled();
        }
    );

    it('does not look up or reserve a hero slot for an unavailable live candidate', () => {
        candidates.set([
            {
                origin: 'favorite',
                item: { ...channel, catalogStatus: 'missing' },
            },
        ]);
        favorites.set([
            favoriteFilm,
            { ...favoriteFilm, id: 40, xtream_id: 400, title: 'Another film' },
        ]);
        const presenter = create();
        expect(presenter.slides()).toHaveLength(4);
        expect(presenter.slides().some((slide) => slide.kind === 'live')).toBe(
            false
        );
        expect(liveDetails).not.toHaveBeenCalled();
    });

    it('builds the rotation from resume, live, favourite and import slides', () => {
        const slides = create().slides();

        expect(slides.map((slide) => [slide.kind, slide.title])).toEqual([
            ['continue', 'Synthetic Series Beta'],
            ['live', 'Synthetic Sports'],
            ['favorite', 'Synthetic Film Gamma'],
            ['added', 'Parallel Stories'],
        ]);
        // A (nearly) finished film is not something to continue.
        expect(slides.some((slide) => slide.title === 'Finished Film')).toBe(
            false
        );
    });

    it('drops a season marker from a series title and leaves movies and live titles alone', () => {
        // The rotation holds four slides: only the series, the live channel
        // and a favorite movie compete here (the finished film never does).
        recentItems.set([
            { ...series, title: 'Synthetic Series Beta (1 сезон)' },
        ]);
        favorites.set([
            { ...favoriteFilm, id: 9, type: 'movie', title: 'Film Season 2' },
        ]);
        addedItems.set([]);
        candidates.set([
            { origin: 'favorite', item: { ...channel, title: 'Sport S01' } },
        ]);
        const presenter = create();
        const titles = presenter.slides().map((slide) => slide.title);
        expect(titles).toContain('Synthetic Series Beta');
        expect(titles).not.toContain('Synthetic Series Beta (1 сезон)');
        expect(titles).toContain('Film Season 2');
        expect(titles).toContain('Sport S01');
    });

    it('keeps the season marker of a series that no episode badge describes', () => {
        // A favorite with no playback row: the marker is the only thing
        // telling two per-season catalog entries of the show apart.
        recentItems.set([]);
        favorites.set([
            { ...favoriteFilm, title: 'Synthetic Film Gamma (2 сезон)' },
        ]);
        addedItems.set([]);
        candidates.set([]);
        const [slide] = create().slides();

        expect(slide.episodeBadge).toBeNull();
        expect(slide.title).toBe('Synthetic Film Gamma (2 сезон)');
    });

    it('resumes an unfinished series and offers a detail-only way in', () => {
        const [resume] = create().slides();

        expect(resume).toMatchObject({
            typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_SERIES',
            reasonLabelKey: 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
            episodeBadge:
                'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE {"season":1,"episode":3}',
            source: 'Synthetic portal',
            progress: 33,
            // No 16:9 backdrop: the poster becomes the blurred stage.
            backdropSource: 'poster',
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
                link: ['/recent', '1'],
                state: { resume: true },
                remainingLabel: {
                    key: 'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
                    params: { minutes: 20 },
                },
            },
            secondaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                state: { resume: false },
            },
        });
    });

    it('shows a favourite channel with its programme on air now', () => {
        const live = create().slides()[1];

        expect(live).toMatchObject({
            typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_LIVE',
            reasonLabelKey: 'WORKSPACE.DASHBOARD.HERO_FAVORITE_CHANNEL',
            programmeTitle: 'Football: farewell match',
            description: 'Live from Moscow.',
            category: 'Sport',
            timeRange: '18:50 – 20:55',
            progress: 35,
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_WATCH_LIVE',
                link: ['/favorite', '3'],
            },
            secondaryAction: null,
        });
    });

    it('leaves the live slide out until a candidate has a programme on air', () => {
        liveDetails.mockReturnValue(null);
        const presenter = create();

        expect(presenter.slides().map((slide) => slide.kind)).not.toContain(
            'live'
        );
    });

    it('opens discovery slides on their detail page, with a safe source label', () => {
        const slides = create().slides();

        // The stored name is a URL with credentials: only its host shows.
        expect(slides[2].source).toBe('4kgood.org:8080');
        expect(slides[2]).toMatchObject({
            year: 2023,
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                link: ['/favorite', '4'],
            },
            secondaryAction: null,
        });
        expect(slides[3]).toMatchObject({
            backdropSource: 'backdrop',
            primaryAction: { link: ['/added', '5'], state: { added: true } },
        });
    });

    it('only requests the added slide when TMDB is off', async () => {
        addedItems.set([
            { ...import1, type: 'series', backdrop_url: undefined },
        ]);
        getSeriesInfo.mockResolvedValue({
            info: { cover: 'https://images.example.test/cover.jpg' },
        });
        const presenter = create();
        presenter.requestMissingArtwork(2);
        expect(getSeriesInfo).not.toHaveBeenCalled();
        presenter.requestMissingArtwork(3);
        await Promise.resolve();
        expect(presenter.slides()[3].backdropSource).toBe('poster');
        expect(getExtras).not.toHaveBeenCalled();
    });

    it('tries TMDB before requesting missing Recently added artwork once from Xtream', async () => {
        tmdbEnabled.set(true);
        const wide = 'https://images.example.test/tmdb-wide.jpg';
        const cover = 'https://images.example.test/series.jpg';
        getExtras.mockResolvedValue({ backdropUrl: wide });
        getSeriesInfo.mockResolvedValue({
            info: { cover, backdrop_path: ['N/A', null] },
        });
        const item = {
            ...import1,
            type: 'series' as const,
            backdrop_url: 'https://images.example.test/stale.jpg',
        };
        addedItems.set([item]);
        const presenter = create();
        TestBed.tick();
        presenter.markImageFailed(item.backdrop_url);
        presenter.requestMissingArtwork(3);
        expect(getSeriesInfo).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(presenter.slides()[3].backdropUrl).toBe(wide);

        presenter.markImageFailed(wide);
        presenter.requestMissingArtwork(3);
        addedItems.set([{ ...item }]);
        TestBed.tick();
        presenter.requestMissingArtwork(3);
        await Promise.resolve();
        expect(getExtras).toHaveBeenCalledTimes(3);
        expect(getSeriesInfo).toHaveBeenCalledTimes(1);
        expect(getSeriesInfo.mock.calls[0][1]).toBe(item.xtream_id);
        expect(presenter.slides()[3]).toMatchObject({
            backdropSource: 'poster',
            backdropUrl: cover,
        });

        addedItems.set([{ ...item, title: 'Synthetic replacement' }]);
        expect(presenter.slides()[3].backdropSource).toBe('fallback');
    });

    it('uses the current match instead of a saved TMDB backdrop for Recently added', async () => {
        const stale = `${TMDB_IMAGE_BASE_URL}/w780/old.jpg`;
        const current = 'https://images.example.test/corrected.jpg';
        addedItems.set([{ ...import1, backdrop_url: stale }]);
        tmdbEnabled.set(true);
        tmdbChoice.set({
            mode: 'manual',
            tmdbId: 42,
            title: 'Synthetic Match',
        });
        getExtras.mockResolvedValue({ backdropUrl: current });
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();
        expect(presenter.slides()[3].backdropUrl).toBe(current);
    });

    it('waits for a cold match store before asking Xtream for artwork', async () => {
        tmdbEnabled.set(true);
        recentItems.set([]);
        favorites.set([]);
        candidates.set([]);
        addedItems.set([
            { ...import1, type: 'series', backdrop_url: undefined },
        ]);
        let loadStore!: () => void;
        const matches = new Promise((resolve) => {
            loadStore = () => resolve({ read: () => null });
        });
        const presenter = create([
            DashboardHeroTmdbService,
            {
                provide: TmdbEnrichmentService,
                useValue: {
                    isEnabled: tmdbEnabled,
                    language: tmdbLanguage,
                    getMatches: () => matches,
                    enrichTv: async () => ({ backdrop_path: '/synthetic.jpg' }),
                },
            },
        ]);
        TestBed.tick();
        await Promise.resolve();
        presenter.requestMissingArtwork(0);
        expect(getSeriesInfo).not.toHaveBeenCalled();
        loadStore();
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(presenter.slides()[0].backdropUrl).toContain('/synthetic.jpg');
        expect(getSeriesInfo).not.toHaveBeenCalled();
    });

    it('patches TMDB extras in, and drops them when TMDB is switched off', async () => {
        tmdbEnabled.set(true);
        const extras: DashboardHeroTmdbExtras = {
            backdropUrl: 'https://tmdb/pharma-wide.jpg',
            posterUrl: null,
            rating: '7.5',
            genres: ['Drama'],
            overview: 'A pharmacist enters big business.',
            year: 2024,
        };
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta' ? extras : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(3);
        expect(presenter.slides()[0]).toMatchObject({
            backdropUrl: 'https://tmdb/pharma-wide.jpg',
            backdropSource: 'backdrop',
            rating: '7.5',
            genres: ['Drama'],
            description: 'A pharmacist enters big business.',
            year: 2024,
        });

        tmdbEnabled.set(false);
        expect(presenter.slides()[0]).toMatchObject({
            backdropSource: 'poster',
            rating: null,
            description: null,
        });
    });

    it('keeps cold manual and automatic hero results on their own slides', async () => {
        const item: PortalRecentItem = {
            ...series,
            id: 21,
            xtream_id: 21,
            title: 'Synthetic Same Title',
            source: 'xtream',
            watch_kind: 'movie',
        };
        recentItems.set([item, { ...item, id: 22, xtream_id: 22 }]);
        favorites.set([]);
        addedItems.set([]);
        candidates.set([]);
        tmdbEnabled.set(true);
        const store = {
            read: ({ itemId }: { itemId: string }) =>
                itemId === '21'
                    ? { mode: 'manual', tmdbId: 604, title: 'Synthetic Match' }
                    : null,
        };
        let loadStore!: () => void;
        const matches = new Promise<typeof store>((resolve) => {
            loadStore = () => resolve(store);
        });
        const enrichMovie = jest.fn(async () => ({
            overview: 'Synthetic automatic plot',
        }));
        const presenter = create([
            DashboardHeroTmdbService,
            {
                provide: TmdbEnrichmentService,
                useValue: {
                    isEnabled: tmdbEnabled,
                    language: tmdbLanguage,
                    getMatches: () => matches,
                    enrichMovie,
                    getDetailsForMatch: async () => ({
                        overview: 'Synthetic manual plot',
                    }),
                },
            },
        ]);
        TestBed.tick();
        loadStore();
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(presenter.slides().map((slide) => slide.description)).toEqual([
            'Synthetic manual plot',
            'Synthetic automatic plot',
        ]);
        expect(enrichMovie).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, null, '/synthetic-old.jpg'])(
        'updates open hero artwork when the same lookup recovers %j',
        async (oldPath) => {
            const item: PortalRecentItem = {
                ...series,
                title: 'Synthetic Series',
                type: 'series',
                source: 'xtream',
                poster_url: undefined,
            };
            recentItems.set([item]);
            favorites.set([]);
            addedItems.set([]);
            candidates.set([]);
            tmdbEnabled.set(true);
            const enrichTv = jest
                .fn()
                .mockResolvedValueOnce(
                    oldPath === undefined ? null : { poster_path: oldPath }
                )
                .mockResolvedValueOnce({ poster_path: '/synthetic-new.jpg' });
            const presenter = create([
                DashboardHeroTmdbService,
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: tmdbEnabled,
                        language: tmdbLanguage,
                        getMatches: async () => ({ read: () => null }),
                        enrichTv,
                    },
                },
            ]);
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));

            const previous = presenter.slides()[0].posterUrl;
            if (oldPath) {
                expect(previous).toContain(oldPath);
                if (previous) presenter.markImageFailed(previous);
            } else {
                expect(previous).toBeFalsy();
            }

            const service = TestBed.inject(DashboardHeroTmdbService);
            const position = positions.get(item.id);
            await service.getExtras(
                item,
                position,
                service.keyFor(item, position),
                previous
                    ? { failedPosterUrls: [previous] }
                    : oldPath === null
                      ? { retryMissingPoster: true }
                      : {}
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(presenter.slides()[0].posterUrl).toContain(
                'synthetic-new.jpg'
            );
        }
    );

    it.each([
        [
            'https://image.tmdb.org/t/p/w1280/synthetic-old.jpg',
            'synthetic-new-backdrop.jpg',
        ],
        [
            'https://artwork.example.test/synthetic-provider.jpg',
            'synthetic-provider.jpg',
        ],
    ])(
        'updates recovered favorite artwork with a saved backdrop %s',
        async (savedBackdrop, expectedBackdrop) => {
            const favorite =
                'https://image.tmdb.org/t/p/w500/synthetic-favorite.jpg';
            const item: PortalRecentItem = {
                ...series,
                title: 'Synthetic Series',
                type: 'series',
                poster_url: undefined,
                backdrop_url: savedBackdrop,
                stalker_item: {
                    id: 'synthetic-series',
                    favoriteContentType: 'series',
                    favoriteArtwork: {
                        url: favorite,
                        fillsCover: false,
                        tmdbMatch: {
                            tmdbId: 99,
                            mediaType: 'tv',
                            mode: 'automatic',
                        },
                    },
                },
            };
            recentItems.set([item]);
            favorites.set([]);
            addedItems.set([]);
            candidates.set([]);
            tmdbEnabled.set(true);
            const presenter = create([
                DashboardHeroTmdbService,
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: tmdbEnabled,
                        language: tmdbLanguage,
                        getMatches: async () => ({ read: () => null }),
                        enrichTv: async ({
                            confirmedTmdbId,
                        }: {
                            confirmedTmdbId?: number;
                        }) =>
                            confirmedTmdbId === 99
                                ? {
                                      poster_path: '/synthetic-new.jpg',
                                      backdrop_path:
                                          '/synthetic-new-backdrop.jpg',
                                  }
                                : null,
                    },
                },
            ]);
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(presenter.slides()[0].posterUrl).toBe(favorite);
            expect(presenter.slides()[0].backdropUrl).toBe(savedBackdrop);

            const service = TestBed.inject(DashboardHeroTmdbService);
            const position = positions.get(item.id);
            const key = service.keyFor(item, position, favorite);
            await service.getExtras(item, position, key, {
                failedPosterUrls: [favorite],
                failedFavoritePosterUrl: favorite,
            });
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(presenter.slides()[0].posterUrl).toContain(
                'synthetic-new.jpg'
            );
            expect(presenter.slides()[0].backdropUrl).toContain(
                expectedBackdrop
            );
        }
    );

    it('loads the series choice for an episode-keyed recent in the hero', async () => {
        const recent: PortalRecentItem = {
            ...series,
            id: 31,
            xtream_id: 501,
            title: 'Synthetic Parent Series',
            source: 'xtream',
            type: 'series',
        };
        recentItems.set([recent]);
        favorites.set([]);
        addedItems.set([]);
        candidates.set([]);
        tmdbEnabled.set(true);
        positions.set(recent.id, {
            contentType: 'episode',
            contentXtreamId: 501,
            seriesXtreamId: 77,
            positionSeconds: 30,
        });
        try {
            const presenter = create([
                DashboardHeroTmdbService,
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled: tmdbEnabled,
                        language: tmdbLanguage,
                        getMatches: async () => ({
                            read: ({ itemId }: { itemId: string }) =>
                                itemId === '77'
                                    ? {
                                          mode: 'manual',
                                          tmdbId: 604,
                                          title: 'Synthetic Match',
                                      }
                                    : { mode: 'provider' },
                        }),
                        getDetailsForMatch: async () => ({
                            overview: 'Synthetic parent plot',
                        }),
                    },
                },
            ]);
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));
            TestBed.tick();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(presenter.slides()[0].description).toBe(
                'Synthetic parent plot'
            );
        } finally {
            positions.delete(recent.id);
        }
    });

    it('loads the extras again when the TMDB language changes', async () => {
        tmdbEnabled.set(true);
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta'
                    ? {
                          backdropUrl: null,
                          posterUrl: null,
                          rating: '7.5',
                          genres: [
                              tmdbLanguage() === 'en-US' ? 'Drama' : 'Драма',
                          ],
                          overview: `plot in ${tmdbLanguage()}`,
                          year: 2024,
                      }
                    : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();
        expect(presenter.slides()[0].description).toBe('plot in en-US');

        tmdbLanguage.set('ru-RU');
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(6);
        expect(presenter.slides()[0]).toMatchObject({
            description: 'plot in ru-RU',
            genres: ['Драма'],
        });
    });

    it('opens a finished fallback title on its details, never "Continue"', () => {
        recentItems.set([watchedMovie]);
        favorites.set([]);
        addedItems.set([]);
        candidates.set([]);
        const [fallback] = create().slides();

        expect(fallback).toMatchObject({
            kind: 'recent',
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                state: { resume: false },
            },
            secondaryAction: null,
        });
    });

    it('falls back to the generated stage when an image fails to load', () => {
        const presenter = create();
        presenter.markImageFailed(
            'https://images.example.test/pharma-poster.jpg'
        );

        expect(presenter.slides()[0]).toMatchObject({
            backdropUrl: undefined,
            backdropSource: 'fallback',
        });
    });

    it('uses a favorite poster in the hero while its TMDB match is enabled', () => {
        const url = 'https://image.tmdb.org/t/p/w500/synthetic-favorite.jpg';
        recentItems.set([
            {
                ...series,
                poster_url: undefined,
                stalker_item: {
                    id: '11',
                    favoriteArtwork: {
                        url,
                        fillsCover: false,
                        tmdbMatch: {
                            tmdbId: 42,
                            mediaType: 'tv',
                            mode: 'automatic',
                        },
                    },
                },
            },
        ]);
        const presenter = create();
        expect(presenter.slides()[0].backdropUrl).toBeUndefined();

        tmdbEnabled.set(true);
        expect(presenter.slides()[0]).toMatchObject({
            posterUrl: url,
            backdropSource: 'poster',
        });

        tmdbChoice.set({ mode: 'provider' });
        expect(presenter.slides()[0].backdropUrl).toBeUndefined();
    });

    it('keeps the skeleton until every source that can feature a title has loaded', () => {
        // J1 profile: no history, no favourites; the Xtream recently-added
        // query runs after the favourites and features the only slide.
        recentItems.set([]);
        favorites.set([]);
        candidates.set([]);
        addedItems.set([]);
        recentLoading.set(true);
        favoritesLoading.set(true);
        addedLoading.set(true);
        const presenter = create();
        expect(presenter.loading()).toBe(true);

        recentLoading.set(false);
        expect(presenter.loading()).toBe(true);

        favoritesLoading.set(false);
        expect(presenter.loading()).toBe(true);

        addedItems.set([import1]);
        addedLoading.set(false);
        expect(presenter.slides().map((slide) => slide.kind)).toEqual([
            'added',
        ]);
        expect(presenter.loading()).toBe(false);
    });

    it('drops the skeleton once every source has loaded with nothing to feature', () => {
        recentItems.set([]);
        favorites.set([]);
        candidates.set([]);
        addedItems.set([]);
        addedLoading.set(true);
        const presenter = create();
        expect(presenter.loading()).toBe(true);

        addedLoading.set(false);
        expect(presenter.loading()).toBe(false);
        expect(presenter.slides()).toEqual([]);
    });

    it('shows a slide without waiting for the slower sources', () => {
        favoritesLoading.set(true);
        addedLoading.set(true);

        expect(create().loading()).toBe(false);
    });

    it('keeps the skeleton until playback positions tell finished titles apart', () => {
        // History only: until the positions arrive the newest row could be a
        // finished title, so neither a resume slide nor the history fallback
        // may stand in for the slide that follows.
        recentItems.set([watchedMovie, series]);
        favorites.set([]);
        candidates.set([]);
        addedItems.set([]);
        positionsSettled.set(false);
        const presenter = create();
        expect(presenter.slides()).toEqual([]);
        expect(presenter.loading()).toBe(true);

        positionsSettled.set(true);
        expect(
            presenter.slides().map((slide) => [slide.kind, slide.title])
        ).toEqual([['continue', 'Synthetic Series Beta']]);
        expect(presenter.loading()).toBe(false);
    });

    describe('with a live channel as the only candidate', () => {
        let onAirNow: ReturnType<typeof signal<boolean>>;

        beforeEach(() => {
            recentItems.set([]);
            favorites.set([]);
            addedItems.set([]);
            onAirNow = signal(false);
            liveDetails = jest.fn(() => (onAirNow() ? onAir : null));
            liveAwaiting.set(true);
        });

        it('keeps the skeleton until the channel has its first programme', () => {
            const presenter = create();
            expect(presenter.slides()).toEqual([]);
            expect(presenter.loading()).toBe(true);

            onAirNow.set(true);
            liveAwaiting.set(false);
            expect(presenter.slides().map((slide) => slide.kind)).toEqual([
                'live',
            ]);
            expect(presenter.loading()).toBe(false);
        });

        it('drops the skeleton once the channel answered with nothing on air', () => {
            const presenter = create();
            expect(presenter.loading()).toBe(true);

            liveAwaiting.set(false);
            expect(presenter.loading()).toBe(false);
        });

        it('stops waiting for a programme that does not come', () => {
            jest.useFakeTimers();
            const presenter = create();
            expect(presenter.loading()).toBe(true);

            jest.advanceTimersByTime(DASHBOARD_HERO_LIVE_ANSWER_WAIT_MS - 1);
            expect(presenter.loading()).toBe(true);
            jest.advanceTimersByTime(1);
            expect(presenter.loading()).toBe(false);
        });
    });

    it('does not bring the skeleton back once it has gone', () => {
        recentItems.set([]);
        favorites.set([]);
        candidates.set([]);
        addedItems.set([]);
        const presenter = create();
        expect(presenter.loading()).toBe(false);

        // A later live lookup (a rail card changed the XMLTV batch) must
        // not insert the skeleton above content that is already placed.
        liveAwaiting.set(true);
        expect(presenter.loading()).toBe(false);
    });
});
