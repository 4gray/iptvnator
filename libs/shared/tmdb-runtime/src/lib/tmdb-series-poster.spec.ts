import { StalkerVodInfo } from '@iptvnator/shared/interfaces';
import { mergeStalkerInfoWithTmdb } from './tmdb-merge';
import { pickSeriesPoster } from './tmdb-series-poster';
import { TmdbTvDetails } from './tmdb.types';

const POSTER = 'https://image.tmdb.org/t/p/w500';
const PORTAL_COVER = 'https://portal.example/cover-4.jpg';
const details: TmdbTvDetails = {
    id: 777,
    name: 'Signal House',
    poster_path: '/show.jpg',
    backdrop_path: '/backdrop.jpg',
    seasons: [
        { season_number: 1, poster_path: '/show.jpg' },
        { season_number: 3, poster_path: null },
        { season_number: 4, poster_path: '/season-4.jpg' },
    ],
};

describe('pickSeriesPoster', () => {
    it.each([
        'Signal House (4 season)',
        'Сигнальный дом (4 сезон)',
        'Signal & House S04',
    ])('takes the season poster for "%s"', (title) => {
        expect(pickSeriesPoster(details, PORTAL_COVER, [title])).toEqual({
            poster: `${POSTER}/season-4.jpg`,
            showPoster: `${POSTER}/show.jpg`,
        });
    });

    it('reads the marker from either title field', () => {
        expect(
            pickSeriesPoster(details, PORTAL_COVER, [
                'Signal House',
                'Signal House S04',
            ]).poster
        ).toBe(`${POSTER}/season-4.jpg`);
    });

    it.each([
        ['no poster', 'Signal House S03'],
        ['no such season', 'Signal House S09'],
    ])('falls back to the provider cover with %s in TMDB', (_case, title) => {
        expect(pickSeriesPoster(details, PORTAL_COVER, [title]).poster).toBe(
            PORTAL_COVER
        );
    });

    it('uses the show poster when neither season nor provider art exists', () => {
        expect(pickSeriesPoster(details, ' ', ['Signal House S03'])).toEqual({
            poster: `${POSTER}/show.jpg`,
        });
    });

    it.each([
        [['Signal House']],
        [['Signal House (1-4 season)']],
        [['Signal House S01-S04']],
        [['Signal House S04', 'Сигнальный дом (1-4 сезон)']],
        [['Signal House S04', 'Signal House S03']],
        [['Signal House Season 1 & Season 4']],
        [['Signal House Season 4 & 1']],
        [['Сигнальный дом (1 и 4 сезон)']],
        [['Signal House (3, 4 season)']],
    ])('keeps the show poster for %j', (titles) => {
        expect(pickSeriesPoster(details, PORTAL_COVER, titles)).toEqual({
            poster: `${POSTER}/show.jpg`,
        });
    });
});

describe('mergeStalkerInfoWithTmdb series poster', () => {
    const info = {
        name: 'Signal House (4 season)',
        movie_image: PORTAL_COVER,
    } as StalkerVodInfo;

    it('shows the named season and remembers the show poster', () => {
        const merged = mergeStalkerInfoWithTmdb(info, details, 'tv');
        expect(merged.movie_image).toBe(`${POSTER}/season-4.jpg`);
        expect(merged.tmdb_show_poster).toBe(`${POSTER}/show.jpg`);
        expect(merged.tmdb_backdrop).toBe(
            'https://image.tmdb.org/t/p/w1280/backdrop.jpg'
        );
    });

    it('reads the season kept only in the catalog title', () => {
        const merged = mergeStalkerInfoWithTmdb(
            {
                ...info,
                name: 'Signal House',
                o_name: 'Signal House',
                listed_name: 'Signal House S04',
            },
            details,
            'tv'
        );
        expect(merged.movie_image).toBe(`${POSTER}/season-4.jpg`);
    });

    it('leaves a movie with a season-like title on its own poster', () => {
        const merged = mergeStalkerInfoWithTmdb(info, details, 'movie');
        expect(merged.movie_image).toBe(`${POSTER}/show.jpg`);
        expect(merged.tmdb_show_poster).toBeUndefined();
    });
});
