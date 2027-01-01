import {
    buildCatalogGenreFacets,
    buildGenreTextFacets,
    catalogGenreKeys,
    filterByCatalogGenre,
    genreTextsNaming,
    summarizeCatalogGenres,
} from './catalog-genres';

describe('catalog genres', () => {
    it.each([
        ['Drama, Crime', ['crime', 'drama']],
        ['Action & Adventure', ['action', 'adventure']],
        ['Sci-Fi & Fantasy', ['fantasy', 'science_fiction']],
        ['Science Fiction / Thriller', ['science_fiction', 'thriller']],
        ['Боевик / Комедия', ['action', 'comedy']],
        ['комедии, мелодрамы', ['comedy', 'romance']],
        ['Семейный, мультфильм', ['animation', 'family']],
        ['Детектив; Криминал', ['crime', 'mystery']],
        ['Фантастика, фэнтези', ['fantasy', 'science_fiction']],
        ['Военный, исторический', ['history', 'war']],
        ['Пригоди, жахи', ['adventure', 'horror']],
        ['Komödie und Drama', ['comedy', 'drama']],
        ['Acción, Animación', ['action', 'animation']],
        ['AKSİYON, Bilim Kurgu', ['action', 'science_fiction']],
        ['Κωμωδία', ['comedy']],
        ['دراما', ['drama']],
        ['Disaster Action Thriller', ['action', 'thriller']],
        ['Animated Family Fantasy', ['animation', 'family', 'fantasy']],
        ['Cosmic Science Fiction', ['science_fiction']],
        ['Криминальная драма', ['crime', 'drama']],
        ['Melodrama, Fiction', ['science_fiction', 'romance']],
        ['Nature / Science', ['documentary']],
        ["Foreign cartoons, Children's", ['animation', 'family']],
        ['Detective, Military, Historical', ['mystery', 'history', 'war']],
        ['Star Wars', []],
    ])('maps %s', (text, keys) => {
        expect(catalogGenreKeys(text)).toEqual(keys);
    });

    it('ignores missing and unknown genre text', () => {
        expect(catalogGenreKeys(undefined)).toEqual([]);
        expect(catalogGenreKeys('')).toEqual([]);
        expect(catalogGenreKeys('4K UHD, Netflix')).toEqual([]);
        expect(
            buildCatalogGenreFacets([null, 'Drama', { genre: 7 }, {}])
        ).toEqual([]);
    });

    const items = [
        { title: 'A', genre: 'Drama, Crime' },
        { title: 'B', genre: 'Драма' },
        { title: 'C', genre: 'Comedy, Talk' },
        { title: 'D' },
        { title: 'E', genre: 'Talk' },
    ];

    it('counts each item once per genre, most frequent first', () => {
        expect(buildCatalogGenreFacets(items)).toEqual([
            { key: 'drama', count: 2 },
            { key: 'comedy', count: 1 },
            { key: 'crime', count: 1 },
        ]);
    });

    it('filters by genre and keeps order', () => {
        expect(
            filterByCatalogGenre(items, 'drama').map((item) => item.title)
        ).toEqual(['A', 'B']);
        expect(filterByCatalogGenre(items, null)).toBe(items);
    });

    it('counts and picks from distinct texts with their item counts', () => {
        const texts = [
            ['Drama, Crime', 3],
            ['drama', 2],
            ['Talk', 4],
            ['Comedy', 1],
        ] as const;
        expect(buildGenreTextFacets(texts)).toEqual([
            { key: 'drama', count: 5 },
            { key: 'crime', count: 3 },
            { key: 'comedy', count: 1 },
        ]);
        expect(genreTextsNaming(texts, 'drama')).toEqual([
            'Drama, Crime',
            'drama',
        ]);
        expect(genreTextsNaming(texts, 'war')).toEqual([]);
    });

    it('summarizes coverage and unmapped names', () => {
        const summary = summarizeCatalogGenres(items);
        expect(summary).toMatchObject({
            total: 5,
            withGenreText: 4,
            withGenre: 3,
            unmapped: [{ name: 'talk', count: 2 }],
        });
    });
});
