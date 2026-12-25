import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import {
    DataService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import type {
    PlaylistMeta,
    StalkerCatalogGenreQuery,
    StalkerCatalogSearchQuery,
} from '@iptvnator/shared/interfaces';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { StalkerSessionService } from '../../stalker-session.service';
import { withStalkerContent } from './with-stalker-content.feature';
import { StalkerCatalogSortMode } from './with-stalker-selection.feature';

jest.mock('@iptvnator/portal/shared/util', () => ({
    ...jest.requireActual('@iptvnator/portal/shared/util'),
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const PLAYLIST = {
    _id: 'playlist-1',
    title: 'Demo Stalker',
    count: 0,
    autoRefresh: false,
    importDate: '2026-04-14T00:00:00.000Z',
    portalUrl: 'http://demo.example/stalker_portal/server/load.php',
    macAddress: '00:1A:79:00:00:01',
    isFullStalkerPortal: false,
} as PlaylistMeta;

const TestContentStore = signalStore(
    { protectedState: false },
    withState({
        currentPlaylist: undefined as PlaylistMeta | undefined,
        selectedContentType: 'vod' as 'vod' | 'series' | 'itv' | 'radio',
        selectedCategoryId: undefined as string | null | undefined,
        searchPhrase: '',
        contentSortMode: 'date-desc' as StalkerCatalogSortMode,
        page: 0,
    }),
    withMethods((store) => ({
        setPage(page: number) {
            patchState(store, { page });
        },
    })),
    withStalkerContent()
);

/** Synthetic catalog the fake copy answers from. */
const TITLES = [
    { id: '1', category_id: '5', name: 'Alpha', genres_str: 'drama, fiction' },
    { id: '2', category_id: '5', name: 'Beta', genres_str: 'comedy' },
    { id: '3', category_id: '6', name: 'Gamma', genres_str: 'drama' },
    { id: '4', category_id: '6', name: 'Delta', genres_str: '' },
];

/** Titles a sync added to the copy after the list was opened. */
let synced: typeof TITLES = [];

type Listing = StalkerCatalogSearchQuery['listing'];

const matching = (term: string, listing: Listing) =>
    [...TITLES, ...synced].filter(
        (title) =>
            title.name.toLowerCase().includes(term.toLowerCase()) &&
            (listing?.categoryId === '*' ||
                listing?.categoryId === title.category_id) &&
            !listing?.excludeCategoryIds?.includes(title.category_id) &&
            (!listing?.genreTexts ||
                listing.genreTexts.includes(title.genres_str))
    );

type ElectronWindow = {
    electron?: {
        dbSearchStalkerCatalog?: jest.Mock;
        dbGetStalkerCatalogGenres?: jest.Mock;
    };
};

async function settle(): Promise<void> {
    for (let turn = 0; turn < 30; turn += 1) {
        TestBed.tick();
        await Promise.resolve();
    }
}

describe('withStalkerContent genres from the local copy', () => {
    let store: InstanceType<typeof TestContentStore>;
    let pages: jest.Mock;
    let genres: jest.Mock;
    let sendIpcEvent: jest.Mock;
    const copyEnabled = signal(true);

    const names = () =>
        store.paginatedContent().map((item) => String(item['name']));
    const facets = () =>
        store.genreFacets().map(({ key, count }) => `${key} ${count}`);

    beforeEach(() => {
        copyEnabled.set(true);
        synced = [];
        pages = jest.fn(
            async (_id: string, query: StalkerCatalogSearchQuery) => {
                const items = matching(query.term, query.listing);
                return { items, total: items.length };
            }
        );
        genres = jest.fn(
            async (_id: string, query: StalkerCatalogGenreQuery) => {
                const counts = new Map<string, number>();
                for (const { genres_str } of matching(
                    query.term,
                    query.listing
                )) {
                    if (!genres_str) continue;
                    counts.set(genres_str, (counts.get(genres_str) ?? 0) + 1);
                }
                return [...counts];
            }
        );
        (window as unknown as ElectronWindow).electron = {
            dbSearchStalkerCatalog: pages,
            dbGetStalkerCatalogGenres: genres,
        };
        sendIpcEvent = jest.fn().mockResolvedValue({
            js: { data: [{ id: 'p1', name: 'Portal' }], total_items: 1 },
        });
        TestBed.configureTestingModule({
            providers: [
                TestContentStore,
                { provide: DataService, useValue: { sendIpcEvent } },
                {
                    provide: SettingsStore,
                    useValue: { stalkerCatalogLab: copyEnabled },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        active: () => false,
                        version: signal(0),
                        lockedStalkerIds: () => [],
                    },
                },
                {
                    provide: StalkerItvCacheService,
                    useValue: {
                        versionFor: () => 0,
                        getChannels: () => null,
                        isUnsupported: () => false,
                        ensureLoaded: jest.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        makeAuthenticatedRequest: jest.fn(),
                        ensureToken: jest
                            .fn()
                            .mockResolvedValue({ token: null }),
                    },
                },
            ],
        });
        store = TestBed.inject(TestContentStore);
    });

    afterEach(() => {
        delete (window as unknown as ElectronWindow).electron;
    });

    async function open(
        categoryId: string,
        playlist: PlaylistMeta = PLAYLIST,
        type: 'vod' | 'series' = 'vod'
    ): Promise<void> {
        patchState(store, {
            currentPlaylist: playlist,
            selectedContentType: type,
        });
        store.setCategories(type, [
            { category_id: '5', category_name: 'A' },
            { category_id: '6', category_name: 'B' },
        ]);
        patchState(store, { selectedCategoryId: categoryId, page: 0 });
        void store.isPaginatedContentLoading();
        await settle();
    }

    it('counts the genres of the list and narrows it to the chosen one', async () => {
        await open('*');
        expect(names()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
        expect(facets()).toEqual(['drama 2', 'comedy 1', 'science_fiction 1']);

        store.setGenreFilter('drama');
        await settle();
        expect(store.activeGenre()).toBe('drama');
        expect(names()).toEqual(['Alpha', 'Gamma']);
        expect(store.totalCount()).toBe(2);
        // The counts stay those of the whole list and are not read again.
        expect(facets()).toEqual(['drama 2', 'comedy 1', 'science_fiction 1']);
        expect(genres).toHaveBeenCalledTimes(1);

        store.setGenreFilter(null);
        await settle();
        expect(names()).toHaveLength(4);
        expect(sendIpcEvent).not.toHaveBeenCalled();
    });

    it('counts and narrows series on their own', async () => {
        await open('*');
        store.setGenreFilter('comedy');
        await settle();

        await open('*', PLAYLIST, 'series');
        expect(store.activeGenre()).toBeNull();
        expect(facets()).toEqual(['drama 2', 'comedy 1', 'science_fiction 1']);

        store.setGenreFilter('drama');
        await settle();
        expect(names()).toEqual(['Alpha', 'Gamma']);
        expect(genres.mock.lastCall?.[1].type).toBe('series');
        expect(pages.mock.lastCall?.[1].type).toBe('series');
    });

    it('recounts for a search inside the genre', async () => {
        await open('*');
        store.setGenreFilter('drama');
        await settle();
        patchState(store, { searchPhrase: 'gam' });
        await settle();
        expect(names()).toEqual(['Gamma']);
        expect(facets()).toEqual(['drama 1']);
        expect(genres).toHaveBeenCalledTimes(2);
    });

    it('ends the choice with the category', async () => {
        await open('5');
        store.setGenreFilter('comedy');
        await settle();
        expect(names()).toEqual(['Beta']);

        await open('6');
        expect(store.activeGenre()).toBeNull();
        expect(names()).toEqual(['Gamma', 'Delta']);
        expect(facets()).toEqual(['drama 1']);

        await open('5');
        expect(store.activeGenre()).toBeNull();
        expect(names()).toEqual(['Alpha', 'Beta']);
    });

    it('leaves hidden categories out of the counts and the list', async () => {
        await open('*', {
            ...PLAYLIST,
            hiddenStalkerCategories: { vod: ['6'] },
        } as PlaylistMeta);
        expect(facets()).toEqual(['comedy 1', 'drama 1', 'science_fiction 1']);
        store.setGenreFilter('drama');
        await settle();
        expect(names()).toEqual(['Alpha']);
        expect(store.totalCount()).toBe(1);
    });

    it('offers no genres for a list the portal answers', async () => {
        patchState(store, { contentSortMode: 'provider' });
        await open('5');
        expect(names()).toEqual(['Portal']);
        expect(facets()).toEqual([]);
        expect(genres).not.toHaveBeenCalled();

        // The provider's own order also suspends a genre already chosen.
        patchState(store, { contentSortMode: 'date-desc' });
        await settle();
        store.setGenreFilter('comedy');
        await settle();
        patchState(store, { contentSortMode: 'provider', page: 0 });
        await settle();
        expect(store.activeGenre()).toBeNull();
        expect(names()).toEqual(['Portal']);
        expect(facets()).toEqual([]);
    });

    it('brings the whole list back when the copy stops answering', async () => {
        await open('5');
        pages.mockResolvedValue(null);
        store.setGenreFilter('comedy');
        await settle();
        expect(store.activeGenre()).toBeNull();
        expect(names()).toEqual(['Portal']);
        expect(facets()).toEqual([]);
        expect(store.contentError()).toBeNull();
    });

    it('reads the genres again when the list is reloaded inside one', async () => {
        await open('*');
        store.setGenreFilter('drama');
        await settle();
        synced = [
            {
                id: '5',
                category_id: '5',
                name: 'Epsilon',
                genres_str: 'drama, war',
            },
        ];

        store.reloadContent();
        // The bar stays up while the genres are read again.
        expect(facets()).toEqual(['drama 2', 'comedy 1', 'science_fiction 1']);
        await settle();

        expect(names()).toEqual(['Alpha', 'Gamma', 'Epsilon']);
        expect(facets()).toEqual([
            'drama 3',
            'comedy 1',
            'science_fiction 1',
            'war 1',
        ]);
    });

    it('goes back to the portal when the lab is off', async () => {
        await open('5');
        store.setGenreFilter('comedy');
        await settle();
        pages.mockClear();

        copyEnabled.set(false);
        store.reloadContent();
        await settle();

        expect(store.activeGenre()).toBeNull();
        expect(names()).toEqual(['Portal']);
        expect(facets()).toEqual([]);
        expect(pages).not.toHaveBeenCalled();
    });
});
