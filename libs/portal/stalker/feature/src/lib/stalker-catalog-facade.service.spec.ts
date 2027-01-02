import { announceActivityChange } from '@iptvnator/services/activity-changes';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { type StalkerCategoryLabel } from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { StalkerCatalogFacadeService } from './stalker-catalog-facade.service';
import { StalkerWorkspaceRouteSession } from './stalker-workspace-route-session.service';

describe('StalkerCatalogFacadeService', () => {
    const playlist = {
        _id: 'playlist-1',
        title: 'Demo Stalker',
        portalUrl: 'http://demo.example/stalker_portal/server/load.php',
        macAddress: '00:1A:79:00:00:01',
        userAgent: 'DemoAgent',
        referrer: 'http://demo.example',
        origin: 'http://demo.example',
    };
    const unsubscribe = jest.fn();
    let playbackUpdateHandler:
        ((data: PlaybackPositionData) => void) | undefined;
    let playbackPositionBridge: {
        onPlaybackPositionUpdate: jest.Mock<
            (() => void) | undefined,
            [(data: PlaybackPositionData) => void]
        >;
    };
    let playbackPositions: {
        savePlaybackPosition: jest.Mock<
            Promise<void>,
            [string, PlaybackPositionData]
        >;
        getPlaybackPosition: jest.Mock<
            Promise<PlaybackPositionData | null>,
            [string, number, 'vod' | 'episode']
        >;
        getSeriesPlaybackPositions: jest.Mock<
            Promise<PlaybackPositionData[]>,
            [string, number]
        >;
        getRecentPlaybackPositions?: jest.Mock;
        getAllPlaybackPositions: jest.Mock<
            Promise<PlaybackPositionData[]>,
            [string]
        >;
        clearPlaybackPosition: jest.Mock<
            Promise<void>,
            [string, number, 'vod' | 'episode']
        >;
    };
    let stalkerStoreMock: Record<string, unknown> & {
        setSearchPhrase: jest.Mock;
        setSelectedItem: jest.Mock;
        setContentSortMode: jest.Mock;
    };

    beforeEach(() => {
        playbackUpdateHandler = undefined;
        unsubscribe.mockReset();
        playbackPositions = {
            savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
            getPlaybackPosition: jest.fn().mockResolvedValue(null),
            getSeriesPlaybackPositions: jest.fn().mockResolvedValue([]),
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
            clearPlaybackPosition: jest.fn().mockResolvedValue(undefined),
        };
        playbackPositionBridge = {
            onPlaybackPositionUpdate: jest.fn(
                (handler: (data: PlaybackPositionData) => void) => {
                    playbackUpdateHandler = handler;
                    return unsubscribe;
                }
            ),
        };
        stalkerStoreMock = {
            isContentRetrying: signal(false),
            isPaginatedContentFailed: signal(null),
            selectedContentType: signal<'vod' | 'series' | 'itv'>('vod'),
            page: signal(0),
            selectedCategoryId: signal<string | null>('5'),
            searchPhrase: signal(''),
            genreFacets: signal([{ key: 'drama', count: 2 }]),
            activeGenre: signal<string | null>(null),
            setGenreFilter: jest.fn(),
            contentSortMode: signal<'date-desc' | 'name-asc' | 'provider'>(
                'date-desc'
            ),
            getSelectedCategory: signal(null),
            getPaginatedContent: signal([]),
            selectedItem: signal(null),
            hasMoreContent: signal(false),
            hasContentAppendError: signal(false),
            isPaginatedContentLoading: signal(false),
            currentPlaylist: signal(playlist),
            getSelectedCategoryLabel: signal({ name: '', labelKey: null }),
            getAllCategoriesForSelectedType: signal([
                { category_id: '7', category_name: 'Drama' },
            ]),
            setSelectedCategory: jest.fn(),
            clearSelectedItem: jest.fn(),
            setSearchPhrase: jest.fn(),
            setContentSortMode: jest.fn(),
            nextPage: jest.fn(),
            retryContentPage: jest.fn(),
            saveCatalogSimilarReturn: jest.fn(() => false),
            restoreCatalogSimilarReturn: jest.fn(),
            setSelectedItem: jest.fn(),
            createLinkToPlayVod: jest.fn(),
            addToFavorites: jest.fn(),
            removeFromFavorites: jest.fn(),
            fetchMovieFileId: jest.fn(),
            fetchLinkToPlay: jest.fn(),
            resolveVodPlayback: jest.fn(),
        };

        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                StalkerCatalogFacadeService,
                {
                    provide: StalkerWorkspaceRouteSession,
                    useValue: { isReady: signal(true) },
                },
                {
                    provide: StalkerStore,
                    useValue: stalkerStoreMock,
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: playbackPositions,
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: playbackPositionBridge,
                },
            ],
        });
    });

    it('re-arms the catalog offset when an intermediate close consumed it', () => {
        const catalog = TestBed.inject(StalkerCatalogFacadeService);
        catalog.saveScrollPosition(420);
        expect(catalog.saveCatalogSimilarReturn(21)).toBe(true);
        expect(catalog.consumeSavedScrollPosition()).toBe(420);

        catalog.restoreCatalogSimilarReturn(22);
        expect(catalog.consumeSavedScrollPosition()).toBeNull();
        catalog.restoreCatalogSimilarReturn(21);
        expect(catalog.consumeSavedScrollPosition()).toBe(420);
        catalog.restoreCatalogSimilarReturn(21);
        expect(catalog.consumeSavedScrollPosition()).toBeNull();
    });

    it('does not re-arm a Similar offset for a different category', () => {
        const catalog = TestBed.inject(StalkerCatalogFacadeService);
        catalog.saveScrollPosition(420);
        catalog.saveCatalogSimilarReturn(21);
        const category = stalkerStoreMock['selectedCategoryId'] as ReturnType<
            typeof signal<string | null>
        >;
        category.set('6');
        catalog.restoreCatalogSimilarReturn(21);
        expect(catalog.consumeSavedScrollPosition()).toBeNull();
    });

    it('refreshes an open filtered catalog after shared activity and unsubscribes on destruction', async () => {
        const catalog = [{ id: '17359', name: 'Synthetic catalog item' }];
        (
            stalkerStoreMock['getPaginatedContent'] as ReturnType<
                typeof signal<typeof catalog>
            >
        ).set(catalog);
        const service = TestBed.inject(StalkerCatalogFacadeService);
        TestBed.tick();
        await Promise.resolve();
        service.hideWatched.setEnabled(true);
        expect(service.hideWatched.enabled()).toBe(true);
        expect(service.paginatedContent()).toEqual(catalog);
        const refresh = jest.spyOn(service, 'refreshPositions');
        playbackPositions.getAllPlaybackPositions.mockResolvedValue([
            {
                contentType: 'vod',
                contentXtreamId: 17359,
                positionSeconds: 100,
                durationSeconds: 100,
            },
        ]);
        announceActivityChange();
        expect(refresh).toHaveBeenCalledWith(playlist._id);
        await refresh.mock.results[0].value;
        expect(service.getItemProgress({ id: '17359' })).toEqual({
            progress: 100,
            watchState: 'watched',
        });
        expect(service.paginatedContent()).toEqual([]);
        playbackPositions.getAllPlaybackPositions.mockResolvedValue([]);
        announceActivityChange();
        await refresh.mock.results[1].value;
        expect(service.getItemProgress({ id: '17359' }).watchState).toBe(
            'unwatched'
        );
        expect(service.paginatedContent()).toEqual(catalog);
        const calls =
            playbackPositions.getAllPlaybackPositions.mock.calls.length;
        TestBed.resetTestingModule();
        announceActivityChange();
        expect(playbackPositions.getAllPlaybackPositions).toHaveBeenCalledTimes(
            calls
        );
    });
    it('keeps the newest activity refresh when an older response finishes last', async () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        TestBed.tick();
        await Promise.resolve();
        let finishOld!: (positions: PlaybackPositionData[]) => void;
        playbackPositions.getAllPlaybackPositions
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        finishOld = resolve;
                    })
            )
            .mockResolvedValueOnce([
                {
                    contentType: 'vod',
                    contentXtreamId: 17359,
                    positionSeconds: 100,
                    durationSeconds: 100,
                },
            ]);
        const refresh = jest.spyOn(service, 'refreshPositions');
        announceActivityChange();
        announceActivityChange();
        expect(refresh).toHaveBeenCalledTimes(2);
        await refresh.mock.results[1].value;
        finishOld([
            {
                contentType: 'vod',
                contentXtreamId: 17359,
                positionSeconds: 10,
                durationSeconds: 100,
            },
        ]);
        await refresh.mock.results[0].value;
        expect(service.getItemProgress({ id: '17359' }).watchState).toBe(
            'watched'
        );
    });

    it('keeps progress ready during a background refresh of an existing snapshot', async () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        TestBed.tick();
        await Promise.resolve();
        expect(service.hideWatched.hasSnapshot()).toBe(true);

        const refresh = jest.spyOn(service, 'refreshPositions');
        announceActivityChange();
        expect(refresh).toHaveBeenCalledWith(playlist._id);
        expect(service.hideWatched.loadState()).toBe('ready');
        await refresh.mock.results[0].value;
    });

    it('ignores a pending positions response after its playlist is cleared', async () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        TestBed.tick();
        await Promise.resolve();
        let finish!: (positions: PlaybackPositionData[]) => void;
        playbackPositions.getAllPlaybackPositions.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const loading = service.refreshPositions(playlist._id);
        (
            stalkerStoreMock['currentPlaylist'] as ReturnType<
                typeof signal<typeof playlist | null>
            >
        ).set(null);
        TestBed.tick();
        finish([
            {
                contentType: 'vod',
                contentXtreamId: 17359,
                positionSeconds: 100,
                durationSeconds: 100,
            },
        ]);
        await loading;
        expect(service.getItemProgress({ id: '17359' }).watchState).toBe(
            'unwatched'
        );
    });

    it('re-labels the every-item genre after a runtime language switch', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: { ALL_CATEGORIES: 'All categories' },
        });
        translate.setTranslation('ru', {
            PORTALS: { ALL_CATEGORIES: 'Все категории' },
        });
        translate.use('en');
        (
            stalkerStoreMock['getSelectedCategoryLabel'] as ReturnType<
                typeof signal<StalkerCategoryLabel>
            >
        ).set({ name: '', labelKey: 'PORTALS.ALL_CATEGORIES' });
        const service = TestBed.inject(StalkerCatalogFacadeService);

        expect(service.selectedCategoryTitle()).toBe('All categories');

        translate.use('ru');

        expect(service.selectedCategoryTitle()).toBe('Все категории');
    });

    it('leaves the every-item title to the view while no category is selected', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        const categoryId = stalkerStoreMock['selectedCategoryId'] as ReturnType<
            typeof signal<string | null>
        >;
        (
            stalkerStoreMock['getSelectedCategoryLabel'] as ReturnType<
                typeof signal<StalkerCategoryLabel>
            >
        ).set({ name: 'News', labelKey: null });

        expect(service.selectedCategoryTitle()).toBe('News');

        categoryId.set(null);

        expect(service.selectedCategoryTitle()).toBeNull();
    });

    it('captions the New titles and hides the sort there', () => {
        const now = new Date().toISOString();
        (
            stalkerStoreMock['getPaginatedContent'] as ReturnType<
                typeof signal<unknown[]>
            >
        ).set([{ id: '1', category_id: '7', iptvnator_first_seen: now }]);
        const catalog = TestBed.inject(StalkerCatalogFacadeService);
        expect(catalog.paginatedContent()[0]).not.toHaveProperty('caption');

        (
            stalkerStoreMock['selectedCategoryId'] as ReturnType<
                typeof signal<string | null>
            >
        ).set('@new');
        expect(catalog.paginatedContent()[0]).toMatchObject({
            caption: 'Drama · today',
        });
        expect(catalog.contentSortMode()).toBeNull();
    });

    it('offers the portal sort orders for movies and series only', () => {
        localStorage.removeItem('stalker-category-sort-mode');
        const catalog = TestBed.inject(StalkerCatalogFacadeService);
        const type = stalkerStoreMock['selectedContentType'] as ReturnType<
            typeof signal<'vod' | 'series' | 'itv'>
        >;

        expect(catalog.sortModes).toEqual([
            'date-desc',
            'name-asc',
            'provider',
        ]);
        expect(catalog.contentSortMode()).toBe('date-desc');
        type.set('series');
        expect(catalog.contentSortMode()).toBe('date-desc');
        type.set('itv');
        expect(catalog.contentSortMode()).toBeNull();
    });

    it('applies, remembers and restores the catalog sort order', () => {
        localStorage.removeItem('stalker-category-sort-mode');
        const catalog = TestBed.inject(StalkerCatalogFacadeService);

        catalog.setContentSortMode('name-asc');
        expect(stalkerStoreMock.setContentSortMode).toHaveBeenCalledWith(
            'name-asc'
        );
        expect(localStorage.getItem('stalker-category-sort-mode')).toBe(
            'name-asc'
        );

        // Orders a portal cannot apply are ignored.
        catalog.setContentSortMode('name-desc');
        catalog.setContentSortMode('rating-desc');
        expect(stalkerStoreMock.setContentSortMode).toHaveBeenCalledTimes(1);

        stalkerStoreMock.setContentSortMode.mockClear();
        catalog.initialize('5');
        expect(stalkerStoreMock.setContentSortMode).toHaveBeenCalledWith(
            'name-asc'
        );
        localStorage.removeItem('stalker-category-sort-mode');
    });

    it('delegates category search query updates to the Stalker store', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);

        service.setSearchQuery('matrix');

        expect(stalkerStoreMock.setSearchPhrase).toHaveBeenCalledWith('matrix');
    });

    it.each([true, false])(
        'reloads persisted watch changes on catalog re-entry (initially watched: %s)',
        async (initiallyWatched) => {
            const watched: PlaybackPositionData = {
                playlistId: playlist._id,
                contentType: 'vod',
                contentXtreamId: 42,
                positionSeconds: 100,
                durationSeconds: 100,
            };
            const items = [{ id: '42' }];
            stalkerStoreMock['getPaginatedContent'] = signal(items);
            playbackPositions.getAllPlaybackPositions.mockResolvedValue(
                initiallyWatched ? [watched] : []
            );
            const service = TestBed.inject(StalkerCatalogFacadeService);
            TestBed.tick();
            await Promise.resolve();
            TestBed.tick();
            service.hideWatched.setEnabled(true);
            expect(service.paginatedContent()).toEqual(
                initiallyWatched ? [] : items
            );

            // Favorites/Recent save to persistence without a catalog event.
            playbackPositions.getAllPlaybackPositions.mockResolvedValue(
                initiallyWatched ? [] : [watched]
            );
            service.initialize('5');
            await Promise.resolve();
            TestBed.tick();
            expect(service.paginatedContent()).toEqual(
                initiallyWatched ? items : []
            );
            expect(service.hideWatched.enabled()).toBe(true);
            expect(
                playbackPositions.getAllPlaybackPositions
            ).toHaveBeenCalledTimes(2);
            expect(
                stalkerStoreMock['setSelectedCategory']
            ).toHaveBeenCalledWith('5');
            expect(stalkerStoreMock['nextPage']).not.toHaveBeenCalled();
        }
    );

    it.each([true, 1, '1'] as const)(
        'normalizes supported is_series flag %p when selecting an item',
        (isSeries) => {
            const service = TestBed.inject(StalkerCatalogFacadeService);

            service.selectItem({ id: '42', is_series: isSeries });

            expect(stalkerStoreMock.setSelectedItem).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: '42',
                    is_series: true,
                })
            );
        }
    );

    it('completes the poster address of a row handed over as the portal sent it', () => {
        const currentPlaylist = stalkerStoreMock[
            'currentPlaylist'
        ] as ReturnType<typeof signal>;
        currentPlaylist.set({
            ...playlist,
            portalUrl: 'http://portal.example/stalker_portal/c',
        });
        const service = TestBed.inject(StalkerCatalogFacadeService);

        service.selectItem({ id: '42', screenshot_uri: '/covers/42.jpg' });

        expect(stalkerStoreMock.setSelectedItem).toHaveBeenCalledWith(
            expect.objectContaining({
                info: expect.objectContaining({
                    movie_image: 'http://portal.example/covers/42.jpg',
                }),
            })
        );
    });

    it.each([true, 1, '1', 'true', 'TRUE'] as const)(
        'normalizes inline series=%p when selecting a VOD item',
        (series) => {
            const service = TestBed.inject(StalkerCatalogFacadeService);

            service.selectItem({ id: '42', series });

            expect(stalkerStoreMock.setSelectedItem).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: '42',
                    is_series: true,
                })
            );
        }
    );

    it.each([false, 0, '0', 'false', '', undefined] as const)(
        'keeps inline series=%p on the ordinary VOD path',
        (series) => {
            const service = TestBed.inject(StalkerCatalogFacadeService);

            service.selectItem({ id: '42', series });

            expect(stalkerStoreMock.setSelectedItem).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: '42',
                    is_series: undefined,
                })
            );
        }
    );

    it.each([true, 1, '1'] as const)(
        'returns empty series progress for supported is_series flag %p',
        (isSeries) => {
            const service = TestBed.inject(StalkerCatalogFacadeService);

            expect(
                service.getItemProgress({ id: '42', is_series: isSeries })
            ).toEqual({ watchState: 'unwatched' });
        }
    );

    it.each([false, 0] as const)(
        'keeps non-series flag %p on the ordinary VOD path',
        (isSeries) => {
            const service = TestBed.inject(StalkerCatalogFacadeService);
            const item = { id: '42', is_series: isSeries };

            service.selectItem(item);

            expect(stalkerStoreMock.setSelectedItem).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: '42',
                    is_series: undefined,
                })
            );
            expect(service.getItemProgress(item)).toEqual({
                progress: 0,
                watchState: 'unwatched',
            });
        }
    );

    it('persists matching external playback updates for the current playlist', async () => {
        TestBed.inject(StalkerCatalogFacadeService);
        await Promise.resolve();

        expect(playbackUpdateHandler).toBeDefined();

        playbackUpdateHandler?.({
            playlistId: playlist._id,
            contentXtreamId: 17359,
            contentType: 'vod',
            positionSeconds: 42,
            durationSeconds: 5400,
        });
        await Promise.resolve();

        expect(playbackPositions.savePlaybackPosition).toHaveBeenCalledWith(
            playlist._id,
            expect.objectContaining({
                playlistId: playlist._id,
                contentXtreamId: 17359,
                contentType: 'vod',
                positionSeconds: 42,
                durationSeconds: 5400,
            })
        );
    });

    it('reports a fully played movie as watched on its catalog card', async () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        await Promise.resolve();

        playbackUpdateHandler?.({
            playlistId: playlist._id,
            contentXtreamId: 17359,
            contentType: 'vod',
            positionSeconds: 5400,
            durationSeconds: 5400,
        });
        await Promise.resolve();

        expect(service.getItemProgress({ id: '17359' })).toEqual({
            progress: 100,
            watchState: 'watched',
        });
    });

    it('ignores external playback updates for other playlists', async () => {
        TestBed.inject(StalkerCatalogFacadeService);
        await Promise.resolve();

        playbackUpdateHandler?.({
            playlistId: 'playlist-2',
            contentXtreamId: 17359,
            contentType: 'vod',
            positionSeconds: 42,
            durationSeconds: 5400,
        });
        await Promise.resolve();

        expect(playbackPositions.savePlaybackPosition).not.toHaveBeenCalled();
    });

    it('splits loading into the initial skeleton and the append tail by portal page', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        const loading = stalkerStoreMock[
            'isPaginatedContentLoading'
        ] as ReturnType<typeof signal<boolean>>;
        const page = stalkerStoreMock['page'] as ReturnType<
            typeof signal<number>
        >;

        loading.set(true);
        page.set(0);
        expect(service.isPaginatedContentLoading()).toBe(true);
        expect(service.isAppending()).toBe(false);

        page.set(1);
        expect(service.isPaginatedContentLoading()).toBe(false);
        expect(service.isAppending()).toBe(true);
    });

    it('guards loadMore behind loading, append errors, and hasMore', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        const loading = stalkerStoreMock[
            'isPaginatedContentLoading'
        ] as ReturnType<typeof signal<boolean>>;
        const hasMore = stalkerStoreMock['hasMoreContent'] as ReturnType<
            typeof signal<boolean>
        >;
        const appendError = stalkerStoreMock[
            'hasContentAppendError'
        ] as ReturnType<typeof signal<boolean>>;
        const nextPage = stalkerStoreMock['nextPage'] as jest.Mock;

        service.loadMore();
        expect(nextPage).not.toHaveBeenCalled();

        hasMore.set(true);
        loading.set(true);
        service.loadMore();
        expect(nextPage).not.toHaveBeenCalled();

        loading.set(false);
        appendError.set(true);
        service.loadMore();
        expect(nextPage).not.toHaveBeenCalled();

        appendError.set(false);
        service.loadMore();
        expect(nextPage).toHaveBeenCalledTimes(1);

        service.retryAppend();
        expect(stalkerStoreMock['retryContentPage']).toHaveBeenCalledTimes(1);
    });

    it('keeps scroll positions per list identity across detours', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        const categoryId = stalkerStoreMock['selectedCategoryId'] as ReturnType<
            typeof signal<string | null>
        >;

        categoryId.set('5');
        service.saveScrollPosition(420);

        // A detour through another category saves its own spot without
        // destroying the first one.
        categoryId.set('7');
        service.saveScrollPosition(50);
        expect(service.consumeSavedScrollPosition()).toBe(50);

        categoryId.set('5');
        expect(service.consumeSavedScrollPosition()).toBe(420);
        // One-shot: consumed positions do not restore twice.
        expect(service.consumeSavedScrollPosition()).toBeNull();
    });

    it('passes the genre bar through and keeps an offset per genre', () => {
        const service = TestBed.inject(StalkerCatalogFacadeService);
        expect(service.genreFacets()).toEqual([{ key: 'drama', count: 2 }]);
        service.saveScrollPosition(420);

        service.setGenreFilter('drama');
        expect(stalkerStoreMock['setGenreFilter']).toHaveBeenCalledWith(
            'drama'
        );
        (
            stalkerStoreMock['activeGenre'] as ReturnType<
                typeof signal<string | null>
            >
        ).set('drama');
        expect(service.genreFilter()).toBe('drama');
        expect(service.consumeSavedScrollPosition()).toBeNull();
    });

    it('never restores a saved offset onto another portal', () => {
        // The route provider (and this facade) survives a same-config portal
        // switch — the identity must include the playlist.
        const service = TestBed.inject(StalkerCatalogFacadeService);
        const currentPlaylist = stalkerStoreMock[
            'currentPlaylist'
        ] as ReturnType<typeof signal<{ _id: string } | undefined>>;

        service.saveScrollPosition(420);

        currentPlaylist.set({ _id: 'portal-b' });
        expect(service.consumeSavedScrollPosition()).toBeNull();

        currentPlaylist.set(playlist as { _id: string });
        expect(service.consumeSavedScrollPosition()).toBe(420);
    });
});
