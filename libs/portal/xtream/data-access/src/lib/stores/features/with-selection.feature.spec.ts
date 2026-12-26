import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    CATALOG_INITIAL_WINDOW,
    CATALOG_WINDOW_CHUNK,
    withSelection,
} from './with-selection.feature';
import { sortByMode } from './with-selection-content.util';

/** A category larger than two render windows, for window-growth tests. */
const BULK_CATEGORY_SIZE = CATALOG_INITIAL_WINDOW + CATALOG_WINDOW_CHUNK + 20;
const bulkVodStreams = Array.from({ length: BULK_CATEGORY_SIZE }, (_, i) => ({
    xtream_id: 1000 + i,
    category_id: '90',
    title: `Bulk ${i + 1}`,
    added: String(1000 - i),
}));

const TestSelectionStore = signalStore(
    withState({
        contentLoadStateByType: {
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        },
        liveCategories: [
            {
                id: 50,
                category_id: '50',
                category_name: 'News',
                type: 'live',
            },
            {
                id: 60,
                category_id: '60',
                category_name: 'Sports',
                type: 'live',
            },
        ],
        liveStreams: [
            {
                xtream_id: 201,
                category_id: '50',
                title: 'World News',
            },
            {
                xtream_id: 202,
                category_id: '60',
                title: 'World Sports',
            },
            {
                xtream_id: 203,
                category_id: '60',
                title: 'Match Day',
            },
        ],
        vodCategories: [
            {
                id: 10,
                category_id: '10',
                category_name: 'Movies',
                type: 'vod',
            },
            {
                id: 20,
                category_id: '20',
                category_name: 'Documentaries',
                type: 'vod',
            },
            {
                id: 90,
                category_id: '90',
                category_name: 'Bulk',
                type: 'vod',
            },
        ],
        vodStreams: [
            {
                xtream_id: 1,
                category_id: '10',
                title: 'First',
                added: '4',
            },
            {
                xtream_id: 2,
                category_id: '10',
                title: 'Second',
                added: '3',
            },
            {
                xtream_id: 3,
                category_id: '10',
                title: 'Third',
                added: '2',
            },
            {
                xtream_id: 4,
                category_id: '10',
                title: 'Fourth',
                added: '1',
            },
            {
                xtream_id: 5,
                category_id: '20',
                title: 'First Contact',
                added: '5',
            },
            {
                xtream_id: 6,
                category_id: '20',
                title: 'Cosmos',
                added: '6',
            },
            {
                xtream_id: 7,
                category_id: '20',
                title: 'İnşaat Belgeseli',
                added: '7',
            },
            ...bulkVodStreams,
        ],
        serialCategories: [
            {
                id: 30,
                category_id: '30',
                category_name: 'Sci-Fi',
                type: 'series',
            },
            {
                id: 40,
                category_id: '40',
                category_name: 'Drama',
                type: 'series',
            },
        ],
        serialStreams: [
            {
                xtream_id: 101,
                category_id: '30',
                id: 203,
                title: 'Stargate SG-1',
                genre: 'Sci-Fi & Fantasy, Drama',
                added: '10',
            },
            {
                xtream_id: 102,
                category_id: '30',
                id: 201,
                title: 'The Expanse',
                genre: 'Драма, Фантастика',
                added: '9',
            },
            {
                xtream_id: 103,
                category_id: '40',
                id: 204,
                title: 'Stargate Atlantis',
                genre: 'Sci-Fi & Fantasy',
                added: '8',
            },
            {
                xtream_id: 104,
                category_id: '40',
                id: 202,
                title: 'The Wire',
                genre: 'Crime, Drama',
                added: '7',
            },
        ],
    }),
    withState<
        PlaybackPositionsState & { currentPlaylist: { id: string } | null }
    >({
        playbackPositions: new Map(),
        seriesPositions: new Map(),
        positionsPlaylistId: 'a',
        positionsLoadState: 'ready',
        currentPlaylist: { id: 'a' },
    }),
    withSelection()
);

describe('withSelection', () => {
    let store: InstanceType<typeof TestSelectionStore>;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                TestSelectionStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        isElectron: true,
                        supportsXtreamSqliteDataSource: true,
                    },
                },
            ],
        });

        store = TestBed.inject(TestSelectionStore);
    });

    it('reveals the first window and grows it with loadMoreContent', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);

        expect(store.getPaginatedContent().length).toBe(CATALOG_INITIAL_WINDOW);
        expect(store.hasMoreContent()).toBe(true);

        store.loadMoreContent();
        expect(store.getPaginatedContent().length).toBe(
            CATALOG_INITIAL_WINDOW + CATALOG_WINDOW_CHUNK
        );

        store.loadMoreContent();
        expect(store.getPaginatedContent().length).toBe(BULK_CATEGORY_SIZE);
        expect(store.hasMoreContent()).toBe(false);

        // No-op once the window covers everything.
        const coveredCount = store.visibleCount();
        store.loadMoreContent();
        expect(store.visibleCount()).toBe(coveredCount);
    });

    it('matches the Turkish dotted capital İ from a lower-case search term (issue #609)', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(20);

        store.setCategorySearchTerm('inş');
        expect(store.getPaginatedContent().map((item) => item.title)).toEqual([
            'İnşaat Belgeseli',
        ]);

        store.setCategorySearchTerm('İNŞ');
        expect(store.getPaginatedContent().map((item) => item.title)).toEqual([
            'İnşaat Belgeseli',
        ]);
    });

    it('keeps the render window when the category search term is unchanged', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        store.loadMoreContent();

        store.setCategorySearchTerm('');

        expect(store.visibleCount()).toBe(
            CATALOG_INITIAL_WINDOW + CATALOG_WINDOW_CHUNK
        );
    });

    it('resets the render window when the category search term changes', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        store.loadMoreContent();

        store.setCategorySearchTerm('bulk');

        expect(store.visibleCount()).toBe(CATALOG_INITIAL_WINDOW);
        expect(store.getPaginatedContent().length).toBe(CATALOG_INITIAL_WINDOW);
    });

    it('resets the render window when the category changes', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        store.loadMoreContent();

        store.setSelectedCategory(10);

        expect(store.visibleCount()).toBe(CATALOG_INITIAL_WINDOW);
    });

    it('keeps per-selection snapshots so a tab detour cannot overwrite them', () => {
        // Regression: VOD (scrolled) → Series → back to VOD. The series view
        // saves its own spot on destroy; with a single slot that save used to
        // replace the VOD snapshot and the round trip lost the position.
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        store.loadMoreContent();
        store.saveCatalogScrollState(1234);

        store.setSelectedContentType('series');
        store.saveCatalogScrollState(0);

        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        expect(store.consumeCatalogScrollState()).toBe(1234);
        expect(store.visibleCount()).toBe(
            CATALOG_INITIAL_WINDOW + CATALOG_WINDOW_CHUNK
        );

        // The series snapshot survived too, under its own identity.
        store.setSelectedContentType('series');
        expect(store.consumeCatalogScrollState()).toBe(0);
    });

    it('restores a saved scroll state only for the matching selection', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(90);
        store.loadMoreContent();
        store.saveCatalogScrollState(1234);

        // A detour to another category must not consume the slot.
        store.setSelectedCategory(10);
        expect(store.consumeCatalogScrollState()).toBeNull();

        // Returning to the saved selection restores window + offset once.
        store.setSelectedCategory(90);
        expect(store.consumeCatalogScrollState()).toBe(1234);
        expect(store.visibleCount()).toBe(
            CATALOG_INITIAL_WINDOW + CATALOG_WINDOW_CHUNK
        );
        expect(store.consumeCatalogScrollState()).toBeNull();
    });

    it('filters all VOD items when no category is selected', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(null);

        store.setCategorySearchTerm('first');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['First Contact', 'First']);
    });

    it('filters all series items across categories when no category is selected', () => {
        store.setSelectedContentType('series');
        store.setSelectedCategory(null);

        store.setCategorySearchTerm('stargate');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['Stargate SG-1', 'Stargate Atlantis']);
    });

    it('restores SQLite provider order across all items and within a category', () => {
        store.setSelectedContentType('series');
        store.setSelectedCategory(null);
        store.setContentSortMode('provider');

        const titles = () =>
            store.selectItemsFromSelectedCategory().map((item) => item.title);

        expect(titles()).toEqual([
            'The Expanse',
            'The Wire',
            'Stargate SG-1',
            'Stargate Atlantis',
        ]);

        store.setSelectedCategory(30);
        expect(titles()).toEqual(['The Expanse', 'Stargate SG-1']);
    });

    it('preserves provider array order regardless of stream ID in web catalogs', () => {
        const items = [
            { id: 99, title: 'Feature preview', added: '7' },
            { id: 3, title: 'A synthetic show', added: '10' },
        ];

        expect(sortByMode(items, 'provider')).toEqual(items);
        expect(sortByMode(items, 'date-desc')).toEqual([items[1], items[0]]);
    });

    it('preserves catalog milliseconds and does not use an update for an undated movie', () => {
        const items = [
            { added: '1700000000', catalog_added: 1700000000100 },
            { added: '1700000000', catalog_added: 1700000000200 },
            { added: '1700000001', catalog_added: 0 },
            { added: '1700000000', catalog_added: null },
        ];

        expect(sortByMode(items, 'date-desc')).toEqual([
            items[1],
            items[0],
            items[3],
            items[2],
        ]);
    });

    it('treats an item without any date as the oldest', () => {
        const items = [
            { id: 1, title: 'Undated' },
            { id: 2, title: 'Unparsable', added: 'N/A' },
            { id: 3, title: 'Dated', added: '1700000000' },
        ];

        expect(sortByMode(items, 'date-desc')).toEqual([
            items[2],
            items[0],
            items[1],
        ]);
        expect(sortByMode(items, 'date-asc')).toEqual([
            items[0],
            items[1],
            items[2],
        ]);
    });

    it('breaks date ties by import order only for SQLite catalogs', () => {
        const items = [
            { id: 9, title: 'Later import', catalog_added: 5 },
            { id: 4, title: 'Earlier import', catalog_added: 5 },
        ];

        expect(sortByMode(items, 'date-desc')).toEqual(items);
        expect(sortByMode(items, 'date-desc', true)).toEqual([
            items[1],
            items[0],
        ]);
        expect(sortByMode(items, 'provider', true)).toEqual([
            items[1],
            items[0],
        ]);
    });

    it('lists SQLite rows by the position a merging refresh saved, the row ID standing in for a missing one', () => {
        const items = [
            { id: 4, title: 'Kept row', catalog_added: 5 },
            {
                id: 91,
                title: 'New last',
                catalog_added: 5,
                provider_order: 1029,
            },
            {
                id: 5,
                title: 'Next kept row',
                catalog_added: 5,
                provider_order: null,
            },
            {
                id: 90,
                title: 'New first',
                catalog_added: 5,
                provider_order: -1020,
            },
        ];
        const listed = [items[3], items[0], items[2], items[1]];

        expect(sortByMode(items, 'provider', true)).toEqual(listed);
        expect(sortByMode(items, 'date-desc', true)).toEqual(listed);
        expect(sortByMode(items, 'provider')).toEqual(items);
    });

    it('keeps VOD category route search scoped to the selected category', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(10);

        store.setCategorySearchTerm('first');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['First']);
    });

    it('keeps series category route search scoped to the selected category', () => {
        store.setSelectedContentType('series');
        store.setSelectedCategory(30);

        store.setCategorySearchTerm('stargate');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['Stargate SG-1']);
    });

    it('keeps live category route search scoped to the selected category', () => {
        store.setSelectedContentType('live');
        store.setSelectedCategory(50);

        store.setCategorySearchTerm('world');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['World News']);
    });

    it('filters all live items across categories when no category is selected', () => {
        store.setSelectedContentType('live');
        store.setSelectedCategory(null);

        store.setCategorySearchTerm('world');

        expect(
            store.selectItemsFromSelectedCategory().map((item) => item.title)
        ).toEqual(['World News', 'World Sports']);
    });

    it('clears the rating filter when the category changes', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(10);
        store.setMinRating(7);
        expect(store.minRating()).toBe(7);

        store.setSelectedCategory(20);

        expect(store.minRating()).toBeNull();
    });

    it('keeps the rating filter when the same category is re-selected', () => {
        store.setSelectedContentType('vod');
        store.setSelectedCategory(10);
        store.setMinRating(7);

        store.setSelectedCategory(10);

        expect(store.minRating()).toBe(7);
    });

    describe('genre bar', () => {
        beforeEach(() => store.setSelectedContentType('series'));

        it('counts the genres of the current list, most frequent first', () => {
            expect(store.genreFacets()).toEqual([
                { key: 'drama', count: 3 },
                { key: 'science_fiction', count: 3 },
                { key: 'fantasy', count: 2 },
                { key: 'crime', count: 1 },
            ]);

            store.setSelectedCategory(40);

            expect(store.genreFacets()).toEqual([
                { key: 'crime', count: 1 },
                { key: 'drama', count: 1 },
                { key: 'fantasy', count: 1 },
                { key: 'science_fiction', count: 1 },
            ]);
        });

        it('filters by genre without changing the counts', () => {
            store.setGenreFilter('drama');

            expect(
                store
                    .selectItemsFromSelectedCategory()
                    .map((item) => item.title)
            ).toEqual(['Stargate SG-1', 'The Expanse', 'The Wire']);
            expect(store.genreFacets()[0]).toEqual({
                key: 'drama',
                count: 3,
            });
        });

        it('combines with search', () => {
            store.setGenreFilter('science_fiction');
            store.setCategorySearchTerm('stargate');

            expect(
                store
                    .selectItemsFromSelectedCategory()
                    .map((item) => item.title)
            ).toEqual(['Stargate SG-1', 'Stargate Atlantis']);
        });

        it('keeps the genre across categories and ignores it where absent', () => {
            store.setGenreFilter('crime');
            store.setSelectedCategory(30);
            expect(store.activeGenre()).toBeNull();
            expect(store.selectItemsFromSelectedCategory()).toHaveLength(2);

            store.setSelectedCategory(null);
            expect(store.activeGenre()).toBe('crime');
            expect(
                store
                    .selectItemsFromSelectedCategory()
                    .map((item) => item.title)
            ).toEqual(['The Wire']);
        });

        it('clears the genre on a content type change', () => {
            store.setGenreFilter('crime');
            store.setSelectedContentType('vod');
            expect(store.genreFilter()).toBeNull();
        });

        it('has no genres for live channels', () => {
            store.setSelectedContentType('live');
            expect(store.genreFacets()).toEqual([]);
        });
    });
});
