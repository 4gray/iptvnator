import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PortalCatalogSortMode,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type { LabsSettings } from '@iptvnator/shared/interfaces';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { XtreamCatalogFacadeService } from './xtream-catalog-facade.service';
import { XtreamCatalogSortOverride } from './xtream-catalog-sort-override';

const PLAYLIST_ONE: XtreamPlaylistData = {
    id: 'playlist-1',
    name: 'Playlist One',
    title: 'Playlist One',
    serverUrl: 'http://localhost:3000',
    username: 'user',
    password: 'secret',
    type: 'xtream',
};

const PLAYLIST_TWO: XtreamPlaylistData = {
    ...PLAYLIST_ONE,
    id: 'playlist-2',
    name: 'Playlist Two',
    title: 'Playlist Two',
};

describe('XtreamCatalogFacadeService', () => {
    let service: XtreamCatalogFacadeService;
    const contentType = signal<'live' | 'vod' | 'series'>('vod');
    const selectedCategory = signal<Record<string, unknown> | null>({
        id: 11,
        name: 'Movies',
    });
    const selectedCategoryId = signal<number | null>(11);
    const paginatedContent = signal<Record<string, unknown>[]>([
        { xtream_id: 1, title: 'A' },
    ]);
    const selectedCategoryItems = signal<Record<string, unknown>[]>([
        { xtream_id: 1, title: 'A' },
        { xtream_id: 2, title: 'B' },
    ]);
    const selectedItem = signal<Record<string, unknown> | null>(null);
    const catalogHeadItems = signal<Record<string, unknown>[] | null>(null);
    const groupVersions = signal(false);
    const groupMovieVersions = signal(false);
    const labs = signal<Partial<LabsSettings>>({});
    const catalogVersions = signal(
        new Map<number, Record<string, unknown>[]>()
    );
    const discovery = { isAvailable: true };
    const hasMoreContent = signal(false);
    const isPaginatedContentLoading = signal(false);
    const contentSortMode = signal<PortalCatalogSortMode>('date-desc');
    const minRating = signal<number | null>(null);
    const watchStateFilter = signal<PortalWatchStateFilter>(null);
    const positionsLoadState = signal<'idle' | 'loading' | 'ready' | 'error'>(
        'idle'
    );
    const positionsPlaylistId = signal<string | null>(null);
    const currentPlaylist = signal<XtreamPlaylistData | null>(PLAYLIST_ONE);

    const xtreamStore = {
        selectedContentType: contentType,
        getSelectedCategory: selectedCategory,
        selectedCategoryId,
        getPaginatedContent: paginatedContent,
        catalogHeadItems,
        groupVersions,
        catalogVersions,
        vodCategories: signal([]),
        selectedTypeContentReady: signal(false),
        groupedCatalogCards: signal((rows: unknown[]) => ({
            cards: rows,
            versions: new Map([[9, rows]]),
        })),
        setGroupVersions: jest.fn((value: boolean) => groupVersions.set(value)),
        setCatalogLabels: jest.fn(),
        setLanguageFilter: jest.fn(),
        setQualityFilter: jest.fn(),
        catalogLabelFacets: signal({
            languages: [],
            notStated: 0,
            qualities: [],
        }),
        activeLanguage: signal<string | null>(null),
        activeQuality: signal(null),
        catalogLabelsOf: signal((item: Record<string, unknown>) =>
            item['xtream_id'] === 1
                ? [
                      {
                          language: 'de',
                          subtitles: null,
                          quality: '4K',
                          title: 'Night Ferry',
                          year: 2021,
                      },
                      {
                          language: 'fr',
                          subtitles: null,
                          quality: null,
                          title: 'Night Ferry',
                          year: 2021,
                      },
                  ]
                : []
        ),
        selectItemsFromSelectedCategory: selectedCategoryItems,
        selectedItem,
        hasMoreContent,
        isPaginatedContentLoading,
        contentSortMode,
        minRating,
        currentPlaylist,
        watchStateFilter,
        positionsLoadState,
        positionsPlaylistId,
        setWatchStateFilter: jest.fn((value: PortalWatchStateFilter) =>
            watchStateFilter.set(value)
        ),
        loadAllPositions: jest.fn().mockResolvedValue(undefined),
        setCategorySearchTerm: jest.fn(),
        setSelectedItem: jest.fn((item: Record<string, unknown> | null) => {
            selectedItem.set(item);
        }),
        setSelectedCategory: jest.fn((categoryId: number | null) => {
            selectedCategoryId.set(categoryId);
        }),
        loadMoreContent: jest.fn(),
        saveCatalogScrollState: jest.fn(),
        consumeCatalogScrollState: jest.fn().mockReturnValue(null),
        setContentSortMode: jest.fn((mode: PortalCatalogSortMode) => {
            contentSortMode.set(mode);
        }),
        setMinRating: jest.fn((value: number | null) => {
            minRating.set(value);
        }),
        setGenreFilter: jest.fn(),
        hasSeriesProgress: jest.fn().mockReturnValue(false),
        getProgressPercent: jest.fn().mockReturnValue(40),
    };

    beforeEach(() => {
        localStorage.removeItem('xtream-category-sort-mode');
        groupMovieVersions.set(false);
        labs.set({});
        groupVersions.set(false);
        catalogVersions.set(new Map());
        contentType.set('vod');
        watchStateFilter.set(null);
        positionsLoadState.set('idle');
        positionsPlaylistId.set(null);
        xtreamStore.setWatchStateFilter.mockClear();
        selectedCategory.set({ id: 11, name: 'Movies' });
        selectedCategoryId.set(11);
        paginatedContent.set([{ xtream_id: 1, title: 'A' }]);
        selectedCategoryItems.set([
            { xtream_id: 1, title: 'A' },
            { xtream_id: 2, title: 'B' },
        ]);
        selectedItem.set(null);
        catalogHeadItems.set(null);
        hasMoreContent.set(false);
        isPaginatedContentLoading.set(false);
        contentSortMode.set('date-desc');
        minRating.set(null);
        currentPlaylist.set(PLAYLIST_ONE);

        xtreamStore.loadAllPositions.mockClear();
        xtreamStore.setCategorySearchTerm.mockClear();
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        xtreamStore.loadMoreContent.mockClear();
        xtreamStore.saveCatalogScrollState.mockClear();
        xtreamStore.consumeCatalogScrollState.mockClear();
        xtreamStore.setContentSortMode.mockClear();
        xtreamStore.setMinRating.mockClear();
        xtreamStore.setGenreFilter.mockClear();
        xtreamStore.hasSeriesProgress.mockClear();
        xtreamStore.getProgressPercent.mockClear();

        TestBed.configureTestingModule({
            providers: [
                XtreamCatalogFacadeService,
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
                { provide: VodSourceDiscoveryService, useValue: discovery },
                {
                    provide: SettingsStore,
                    useValue: {
                        groupMovieVersions,
                        language: signal('en'),
                        resolvedLabs: labs,
                    },
                },
            ],
        });

        service = TestBed.inject(XtreamCatalogFacadeService);
    });

    it('titles a selected category and leaves the every-item title to the view', () => {
        expect(service.selectedCategoryTitle()).toBe('Movies');

        selectedCategoryId.set(null);
        selectedCategory.set({ id: 0, name: '' });

        expect(service.selectedCategoryTitle()).toBeNull();
    });

    it.each(['vod', 'series'] as const)(
        'titles a raw PWA %s category without relying on the desktop shape',
        (type) => {
            contentType.set(type);
            selectedCategory.set({
                category_id: '11',
                category_name: 'Международное кино · Culture & cinéma',
                parent_id: 0,
            });

            expect(service.selectedCategoryTitle()).toBe(
                'Международное кино · Culture & cinéma'
            );
        }
    );

    it('preserves normalized title precedence and the all-items fallback', () => {
        selectedCategory.set({ name: 'Desktop', category_name: 'Provider' });
        expect(service.selectedCategoryTitle()).toBe('Desktop');
        selectedCategory.set({ title: 'Legacy', category_name: 'Provider' });
        expect(service.selectedCategoryTitle()).toBe('Legacy');
        selectedCategoryId.set(null);
        expect(service.selectedCategoryTitle()).toBeNull();
    });

    it('delegates category search to the Xtream store', () => {
        service.setSearchQuery('matrix');

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith(
            'matrix'
        );
    });

    it('exposes store-driven windowed content, hasMore, and category counts', () => {
        expect(service.paginatedContent()).toEqual([
            { xtream_id: 1, title: 'A' },
        ]);
        expect(service.hasMore()).toBe(false);
        expect(service.categoryItemCount()).toBe(2);

        paginatedContent.set([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
        ]);
        selectedCategoryItems.set([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
            { xtream_id: 5, title: 'E' },
        ]);
        hasMoreContent.set(true);

        expect(service.paginatedContent()).toEqual([
            { xtream_id: 3, title: 'C' },
            { xtream_id: 4, title: 'D' },
        ]);
        expect(service.hasMore()).toBe(true);
        expect(service.categoryItemCount()).toBe(3);
    });

    it('shows the first page read ahead of a list that is still loading', () => {
        const firstPage = Array.from({ length: 50 }, (_, index) => ({
            xtream_id: index + 1,
            title: `Synthetic Film ${index + 1}`,
        }));
        isPaginatedContentLoading.set(true);
        paginatedContent.set([]);
        selectedCategoryItems.set([]);
        catalogHeadItems.set(firstPage);

        expect(service.paginatedContent()).toEqual(firstPage);
        expect(service.isPaginatedContentLoading()).toBe(false);
        // A full page: the rest is on its way, and the total is not known.
        expect(service.hasMore()).toBe(true);
        expect(service.isAppending()).toBe(true);
        expect(service.isItemCountPending()).toBe(true);
        expect(service.categoryItemCount()).toBe(50);

        // A page that is not full is the whole list.
        catalogHeadItems.set(firstPage.slice(0, 7));
        expect(service.hasMore()).toBe(false);
        expect(service.isAppending()).toBe(false);
        expect(service.isItemCountPending()).toBe(true);

        // The list is here: the store's own selectors answer again.
        catalogHeadItems.set(null);
        isPaginatedContentLoading.set(false);
        paginatedContent.set(firstPage);
        selectedCategoryItems.set([...firstPage, { xtream_id: 51 }]);
        hasMoreContent.set(true);
        expect(service.paginatedContent()).toEqual(firstPage);
        expect(service.hasMore()).toBe(true);
        expect(service.isAppending()).toBe(false);
        expect(service.isItemCountPending()).toBe(false);
        expect(service.categoryItemCount()).toBe(51);
    });

    it('keeps the loading state of a list that has no first page', () => {
        isPaginatedContentLoading.set(true);

        expect(service.isPaginatedContentLoading()).toBe(true);
        expect(service.isItemCountPending()).toBe(false);
    });

    it('delegates loadMore and the scroll-position handoff to the store', () => {
        service.loadMore();
        expect(xtreamStore.loadMoreContent).toHaveBeenCalledTimes(1);

        service.saveScrollPosition(420);
        expect(xtreamStore.saveCatalogScrollState).toHaveBeenCalledWith(420);

        xtreamStore.consumeCatalogScrollState.mockReturnValueOnce(420);
        expect(service.consumeSavedScrollPosition()).toBe(420);
        expect(service.consumeSavedScrollPosition()).toBeNull();

        // Synchronous in-memory appends never surface async tail states.
        expect(service.isAppending()).toBe(false);
        expect(service.appendError()).toBe(false);
    });

    it('drops a requested order its navigation never used', () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
        TestBed.inject(XtreamCatalogSortOverride).request('date-desc');
        now.mockReturnValue(60_000);

        service.initialize('42');

        expect(xtreamStore.setContentSortMode).toHaveBeenLastCalledWith(
            'name-asc'
        );
        now.mockRestore();
    });

    it('opens once in a requested order without saving it', () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');
        TestBed.inject(XtreamCatalogSortOverride).request('date-desc');

        service.initialize('42');
        expect(xtreamStore.setContentSortMode).toHaveBeenLastCalledWith(
            'date-desc'
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-asc'
        );

        service.initialize('42');
        expect(xtreamStore.setContentSortMode).toHaveBeenLastCalledWith(
            'name-asc'
        );
    });

    it('restores saved sort mode, sets the selected category, and refreshes positions on each catalog entry', () => {
        localStorage.setItem('xtream-category-sort-mode', 'name-asc');

        service.initialize('42');
        service.initialize('77');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith('name-asc');
        expect(xtreamStore.setSelectedCategory).toHaveBeenLastCalledWith(77);
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledTimes(2);
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledWith('playlist-1');

        currentPlaylist.set(PLAYLIST_TWO);
        service.initialize('88');

        expect(xtreamStore.loadAllPositions).toHaveBeenCalledTimes(3);
        expect(xtreamStore.loadAllPositions).toHaveBeenLastCalledWith(
            'playlist-2'
        );
    });

    it('exposes Movies-only capability and normalizes its filter and readiness by source', () => {
        expect(service.supportsWatchStateFilter).toBe(true);
        service.setWatchStateFilter('watched');
        expect(service.watchStateFilter()).toBe('watched');
        positionsPlaylistId.set('playlist-1');
        positionsLoadState.set('ready');
        expect(service.watchFilterLoadState()).toBe('ready');
        currentPlaylist.set(PLAYLIST_TWO);
        expect(service.watchFilterLoadState()).toBe('idle');
        positionsPlaylistId.set('playlist-2');
        positionsLoadState.set('error');
        expect(service.watchFilterLoadState()).toBe('error');
        contentType.set('series');
        expect(service.supportsWatchStateFilter).toBe(false);
        expect(service.watchStateFilter()).toBeNull();
        expect(service.watchFilterLoadState()).toBe('idle');
        service.setWatchStateFilter('unwatched');
        expect(xtreamStore.setWatchStateFilter).toHaveBeenCalledTimes(1);
        contentType.set('live');
        expect(service.supportsWatchStateFilter).toBe(false);
    });

    it('retries only the current source and handles rejected position reads', async () => {
        xtreamStore.loadAllPositions.mockRejectedValueOnce(
            new Error('read failed')
        );
        service.retryWatchFilterPositions();
        await Promise.resolve();
        await Promise.resolve();
        expect(xtreamStore.loadAllPositions).toHaveBeenCalledWith('playlist-1');
        currentPlaylist.set(PLAYLIST_TWO);
        service.retryWatchFilterPositions();
        expect(xtreamStore.loadAllPositions).toHaveBeenLastCalledWith(
            'playlist-2'
        );
        xtreamStore.loadAllPositions.mockClear();
        service.setWatchStateFilter('watched');
        service.setContentSortMode('name-asc');
        service.loadMore();
        expect(xtreamStore.loadAllPositions).not.toHaveBeenCalled();
    });

    it('persists sort mode changes and delegates them to the store', () => {
        service.setContentSortMode('name-desc');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
            'name-desc'
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'name-desc'
        );
    });

    it('restores provider order for Xtream movies and series only', () => {
        localStorage.setItem('xtream-category-sort-mode', 'provider');
        contentType.set('live');

        service.initialize();

        expect(service.supportsProviderOrder).toBe(false);
        expect(service.contentSortMode()).toBe('date-desc');

        contentType.set('series');
        service.initialize();

        expect(service.supportsProviderOrder).toBe(true);
        expect(service.contentSortMode()).toBe('provider');

        contentType.set('live');

        expect(service.contentSortMode()).toBe('date-desc');
    });

    it('keeps rating sort modes out of live content', () => {
        contentSortMode.set('rating-desc');
        contentType.set('live');

        expect(service.supportsRatingSort).toBe(false);
        expect(service.contentSortMode()).toBe('date-desc');

        service.setContentSortMode('rating-asc');

        expect(xtreamStore.setContentSortMode).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-category-sort-mode')).toBeNull();

        contentType.set('vod');

        expect(service.supportsRatingSort).toBe(true);
        expect(service.contentSortMode()).toBe('rating-desc');

        service.setContentSortMode('rating-asc');

        expect(xtreamStore.setContentSortMode).toHaveBeenCalledWith(
            'rating-asc'
        );
        expect(localStorage.getItem('xtream-category-sort-mode')).toBe(
            'rating-asc'
        );
    });

    it('does not restore saved rating sort modes for live content', () => {
        contentType.set('live');
        localStorage.setItem('xtream-category-sort-mode', 'rating-desc');

        service.initialize('42');

        expect(xtreamStore.setContentSortMode).not.toHaveBeenCalled();
        expect(service.contentSortMode()).toBe('date-desc');
    });

    it('takes a genre choice for movies and series, not for live content', () => {
        service.setGenreFilter('drama');
        expect(xtreamStore.setGenreFilter).toHaveBeenCalledWith('drama');

        contentType.set('live');
        service.setGenreFilter('comedy');
        expect(xtreamStore.setGenreFilter).toHaveBeenCalledTimes(1);
    });

    it('exposes rating refinements only for VOD and series content', () => {
        minRating.set(8);

        expect(service.supportsRatingSort).toBe(true);
        expect(service.minRating?.()).toBe(8);

        service.setMinRating(7);

        expect(xtreamStore.setMinRating).toHaveBeenCalledWith(7);

        contentType.set('series');

        expect(service.supportsRatingSort).toBe(true);
        expect(service.minRating?.()).toBe(7);

        xtreamStore.setMinRating.mockClear();
        contentType.set('live');

        expect(service.supportsRatingSort).toBe(false);
        expect(service.minRating?.()).toBeNull();

        service.setMinRating(9);

        expect(xtreamStore.setMinRating).not.toHaveBeenCalled();
    });

    it('maps movie progress and series episode rows onto one watch state', () => {
        xtreamStore.getProgressPercent.mockReturnValue(40);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 40,
            watchState: 'in-progress',
        });

        xtreamStore.getProgressPercent.mockReturnValue(95);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 95,
            watchState: 'watched',
        });

        xtreamStore.getProgressPercent.mockReturnValue(0);
        expect(service.getItemProgress({ xtream_id: 1 })).toEqual({
            progress: 0,
            watchState: 'unwatched',
        });

        // A series card only knows that some episode was started; the
        // catalog list cannot tell whether every episode is done.
        contentType.set('series');
        xtreamStore.hasSeriesProgress.mockReturnValue(true);
        expect(service.getItemProgress({ series_id: 7 })).toEqual({
            watchState: 'in-progress',
        });
        xtreamStore.hasSeriesProgress.mockReturnValue(false);
        expect(service.getItemProgress({ series_id: 7 })).toEqual({
            watchState: 'unwatched',
        });
    });

    describe('grouped versions', () => {
        const versions = [
            { xtream_id: 1, category_id: 11, title: 'A HD' },
            { xtream_id: 2, category_id: 12, title: 'A 4K' },
        ];
        const progressOfSecond = (percent: number) =>
            xtreamStore.getProgressPercent.mockImplementation((id: number) =>
                id === 2 ? percent : 0
            );

        it('follows the setting', () => {
            TestBed.tick();
            expect(groupVersions()).toBe(false);
            groupMovieVersions.set(true);
            TestBed.tick();
            expect(groupVersions()).toBe(true);
        });

        it('stays off where the movie page cannot offer the versions', () => {
            groupMovieVersions.set(true);
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    XtreamCatalogFacadeService,
                    { provide: XtreamStore, useValue: xtreamStore },
                    {
                        provide: SettingsStore,
                        useValue: { groupMovieVersions },
                    },
                    {
                        provide: VodSourceDiscoveryService,
                        useValue: { isAvailable: false },
                    },
                ],
            });
            TestBed.inject(XtreamCatalogFacadeService);
            TestBed.tick();
            expect(groupVersions()).toBe(false);
        });

        it('knows the versions of a page read ahead of the list', () => {
            progressOfSecond(60);
            catalogHeadItems.set([{ xtream_id: 9 }, { xtream_id: 2 }]);
            expect(service.getItemProgress({ xtream_id: 9 })).toEqual({
                progress: 60,
                watchState: 'in-progress',
                versionCount: 2,
                versionFormats: [],
            });
        });

        it('shows and opens the version that was watched', () => {
            catalogVersions.set(new Map([[1, versions]]));
            progressOfSecond(60);
            expect(service.getItemProgress(versions[0])).toEqual({
                progress: 60,
                watchState: 'in-progress',
                versionCount: 2,
                versionFormats: ['4K', 'HD'],
                title: 'A',
            });
            selectedCategoryId.set(null);
            expect(service.selectItem(versions[0])).toEqual(['12', '2']);

            progressOfSecond(0);
            expect(service.selectItem(versions[0])).toEqual(['11', '1']);
        });
    });

    describe('language and quality labels', () => {
        const switchOn = (cleanTitles: boolean) => {
            labs.set({
                catalogLabels: true,
                catalogLabelsOptions: { languages: ['fr'], cleanTitles },
            });
            TestBed.tick();
        };

        it('adds nothing to a card while the lab is off', () => {
            TestBed.tick();
            expect(xtreamStore.setCatalogLabels).toHaveBeenLastCalledWith(null);
            expect(service.labels.enabled()).toBe(false);
            expect(
                service.getItemProgress({ xtream_id: 1 })
            ).not.toHaveProperty('languages');
        });

        it('names the languages, the formats and the clean title', () => {
            switchOn(true);
            expect(xtreamStore.setCatalogLabels).toHaveBeenLastCalledWith([
                'fr',
            ]);
            expect(
                service.getItemProgress({ xtream_id: 1, title: 'DE - X' })
            ).toMatchObject({
                title: 'Night Ferry',
                year: 2021,
                versionFormats: ['4K'],
                languages: [
                    { code: 'fr', preferred: true },
                    { code: 'de', preferred: false },
                ],
            });
        });

        it('names only the formats of the chosen language', () => {
            switchOn(true);
            xtreamStore.activeLanguage.set('fr');
            expect(
                service.getItemProgress({ xtream_id: 1 }).versionFormats
            ).toEqual([]);
            xtreamStore.activeLanguage.set('de');
            expect(
                service.getItemProgress({ xtream_id: 1 }).versionFormats
            ).toEqual(['4K']);
        });

        it('keeps the title of the source when asked to', () => {
            switchOn(false);
            const card = service.getItemProgress({ xtream_id: 1 });
            expect(card).not.toHaveProperty('title');
            expect(card).not.toHaveProperty('year');
            expect(card.languages).toHaveLength(2);
        });
    });
});
