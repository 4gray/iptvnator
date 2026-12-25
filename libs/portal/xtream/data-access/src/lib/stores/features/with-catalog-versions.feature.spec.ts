import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

const movie = (
    xtream_id: number,
    title: string,
    added: number,
    category = 1
) => ({
    xtream_id,
    id: xtream_id,
    title,
    category_id: String(category),
    added: String(added),
    rating: xtream_id === 2 ? 9 : 5,
});
const movies = [
    movie(1, 'Red Harbor (2021) HD', 40),
    movie(2, 'Red Harbor (2021) 4K', 30, 2),
    movie(3, 'Blue River (2020)', 20),
    movie(4, 'Red Harbor (2021) FHD', 10),
];
const TestStore = signalStore(
    { protectedState: false },
    withState({
        vodStreams: movies,
        vodCategories: [
            { category_id: '1', name: 'Drama' },
            { category_id: '2', name: '4K | Movies' },
        ],
        serialStreams: movies,
        serialCategories: [{ category_id: '1' }, { category_id: '2' }],
    }),
    withState<
        PlaybackPositionsState & { currentPlaylist: { id: string } | null }
    >({
        currentPlaylist: { id: 'a' },
        playbackPositions: new Map(),
        seriesPositions: new Map(),
        positionsPlaylistId: 'a',
        positionsLoadState: 'ready',
    }),
    withSelection()
);
const position = (id: number, seconds: number): PlaybackPositionData => ({
    playlistId: 'a',
    contentType: 'vod',
    contentXtreamId: id,
    positionSeconds: seconds,
    durationSeconds: 100,
});

describe('grouped versions in the movie catalog', () => {
    let store: InstanceType<typeof TestStore>;
    const shown = () =>
        store.getPaginatedContent().map((item) => item.xtream_id);

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
            ],
        });
        store = TestBed.inject(TestStore);
    });

    it('shows every row until it is switched on, then one card per film', () => {
        expect(shown()).toEqual([1, 2, 3, 4]);
        expect(store.catalogVersions().size).toBe(0);

        store.setGroupVersions(true);

        expect(shown()).toEqual([1, 3]);
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(2);
        expect(
            store
                .catalogVersions()
                .get(1)
                ?.map((item) => item.xtream_id)
        ).toEqual([1, 2, 4]);
    });

    it('groups what the category, rating and order leave', () => {
        store.setGroupVersions(true);
        store.setSelectedCategory(1);
        expect(shown()).toEqual([1, 3]);
        expect(store.catalogVersions().get(1)).toHaveLength(2);

        store.setSelectedCategory(null);
        store.setMinRating(8);
        expect(shown()).toEqual([2]);

        store.setMinRating(null);
        store.setContentSortMode('date-asc');
        expect(shown()).toEqual([4, 3]);
    });

    it('gives a card the watch state of the version watched furthest', () => {
        store.setGroupVersions(true);
        patchState(store, {
            playbackPositions: new Map([
                ['vod_1', position(1, 20)],
                ['vod_4', position(4, 100)],
            ]),
        });
        store.setWatchStateFilter('watched');
        expect(shown()).toEqual([1]);
        store.setWatchStateFilter('in-progress');
        expect(shown()).toEqual([]);
        store.setWatchStateFilter('unwatched');
        expect(shown()).toEqual([3]);
    });

    it('leaves series alone and groups rows read ahead of the list', () => {
        store.setGroupVersions(true);
        expect(store.groupedCatalogCards()(movies)).toHaveLength(2);
        store.setSelectedContentType('series');
        expect(shown()).toEqual([1, 2, 3, 4]);
        expect(store.groupedCatalogCards()(movies)).toBe(movies);
    });

    it('starts a changed list from its top', () => {
        store.saveCatalogScrollState(900);
        store.setGroupVersions(true);
        expect(store.consumeCatalogScrollState()).toBeNull();
    });
});
