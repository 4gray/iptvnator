import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

const movie = (
    xtream_id: number,
    title: string,
    category: number,
    genre?: string
) => ({
    xtream_id,
    id: xtream_id,
    title,
    category_id: String(category),
    added: String(100 - xtream_id),
    genre,
});
const movies = [
    movie(1, 'FR - Red Harbor (2021)', 1, 'Drama'),
    movie(2, 'DE - Red Harbor (2021) 4K', 2),
    movie(3, 'EN - Red Harbor (2021) [HD]', 3),
    movie(4, 'Blue River (2020)', 2),
    movie(5, 'Quiet Field (2019)', 4),
    movie(6, 'FR - Night Ferry (2018)', 1),
    movie(7, 'FR - Long Winter (2017)', 1),
    movie(8, 'DE - Glass Tower (2016)', 2),
    movie(9, 'DE - Paper Moon Bay (2015)', 2),
    movie(10, 'EN - Salt Road (2014)', 3),
    movie(11, 'EN - Iron Orchard (2013)', 3),
];
const categories = [
    { category_id: '1', name: 'FR | FILMS' },
    { category_id: '2', name: 'DE | FILME' },
    { category_id: '3', name: 'EN | MOVIES' },
    { category_id: '4', name: 'Drama' },
];
const TestStore = signalStore(
    { protectedState: false },
    withState({
        vodStreams: movies,
        vodCategories: categories,
        serialStreams: movies.slice(0, 5),
        serialCategories: categories,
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

describe('language and quality labels in the catalog', () => {
    let store: InstanceType<typeof TestStore>;
    const shown = () =>
        store.getPaginatedContent().map((item) => item.xtream_id);
    const counts = () =>
        Object.fromEntries(
            store
                .catalogLabelFacets()
                .languages.map(({ key, count }) => [key, count])
        );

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

    it('leaves the list and its rows alone while the lab is off', () => {
        store.setLanguageFilter('de');

        expect(store.getPaginatedContent()).toEqual(movies);
        expect(store.catalogLabelFacets().languages).toEqual([]);
        expect(store.catalogLabelsOf()(movies[0])).toEqual([]);
    });

    it('counts languages and narrows the list to one', () => {
        store.setCatalogLabels(['de']);

        expect(counts()).toEqual({ de: 4, fr: 3, en: 3 });
        expect(store.catalogLabelFacets().notStated).toBe(1);

        store.setLanguageFilter('de');
        expect(shown()).toEqual([2, 4, 8, 9]);
        expect(store.catalogLabelFacets().qualities).toEqual([
            { key: '4K', count: 1 },
        ]);

        store.setQualityFilter('4K');
        expect(shown()).toEqual([2]);

        store.setQualityFilter(null);
        store.setLanguageFilter('none');
        expect(shown()).toEqual([5]);
    });

    it('shows every item of a list that does not have the language', () => {
        store.setCatalogLabels(['de']);
        store.setLanguageFilter('de');
        store.setSelectedCategory(1);

        expect(store.activeLanguage()).toBeNull();
        expect(shown()).toEqual([1, 6, 7]);

        store.setSelectedCategory(2);
        expect(store.activeLanguage()).toBe('de');
    });

    it('keeps the language and drops the quality on a type change', () => {
        store.setCatalogLabels(['de']);
        store.setLanguageFilter('de');
        store.setQualityFilter('4K');
        store.setSelectedContentType('series');

        expect(store.activeLanguage()).toBe('de');
        expect(store.qualityFilter()).toBeNull();
    });

    describe('with grouped versions', () => {
        beforeEach(() => store.setGroupVersions(true));

        it('joins copies in other languages only while the lab is on', () => {
            expect(shown().slice(0, 3)).toEqual([1, 2, 3]);

            store.setCatalogLabels([]);
            expect(shown().slice(0, 2)).toEqual([1, 4]);
        });

        it('lets the copy in the preferred language stand for the film', () => {
            store.setCatalogLabels(['de', 'en']);

            const [card] = store.getPaginatedContent();
            // In place of the first copy, with the genre of the film.
            expect(card).toMatchObject({ xtream_id: 2, genre: 'Drama' });
            expect(
                store
                    .catalogLabelsOf()(card)
                    .map(({ language }) => language)
            ).toEqual(['de', 'fr', 'en']);
        });

        it('keeps the matching copies and still names every language', () => {
            store.setCatalogLabels(['de']);
            store.setLanguageFilter('en');

            const [card] = store.getPaginatedContent();
            expect(card.xtream_id).toBe(3);
            expect(store.catalogVersions().get(3)).toBeUndefined();
            expect(
                store
                    .catalogLabelsOf()(card)
                    .map(({ language }) => language)
            ).toEqual(['en', 'de', 'fr']);
        });
    });
});
