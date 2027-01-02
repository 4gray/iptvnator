import { trimDetailsForCache } from './tmdb-cache-payload';
import { pickTmdbLogo, tmdbLogoUrl } from './tmdb-logo';
import { TmdbDetails } from './tmdb.types';

const details = (logos: NonNullable<TmdbDetails['images']>['logos']) =>
    ({ id: 1, images: { logos } }) as TmdbDetails;

describe('tmdb title logo', () => {
    it('prefers the request language, then English, then a wordless mark', () => {
        const logos = [
            { file_path: '/plain.png', iso_639_1: null, vote_average: 9 },
            { file_path: '/en.png', iso_639_1: 'en', vote_average: 8 },
            { file_path: '/de.png', iso_639_1: 'de', vote_average: 1 },
        ];
        expect(pickTmdbLogo(details(logos))?.file_path).toBe('/de.png');
        expect(pickTmdbLogo(details(logos.slice(0, 2)))?.file_path).toBe(
            '/en.png'
        );
        expect(pickTmdbLogo(details(logos.slice(0, 1)))?.file_path).toBe(
            '/plain.png'
        );
    });

    it('takes the best rated logo within a language and skips empty paths', () => {
        const picked = pickTmdbLogo(
            details([
                { file_path: null, iso_639_1: 'en', vote_average: 10 },
                { file_path: '/low.png', iso_639_1: 'en', vote_average: 2 },
                { file_path: '/high.png', iso_639_1: 'en', vote_average: 6 },
            ])
        );
        expect(picked?.file_path).toBe('/high.png');
    });

    it('builds a sized PNG url, also for logos stored as SVG', () => {
        expect(
            tmdbLogoUrl(details([{ file_path: '/mark.svg', iso_639_1: 'en' }]))
        ).toBe('https://image.tmdb.org/t/p/w500/mark.png');
        expect(tmdbLogoUrl(details([]))).toBeNull();
        expect(tmdbLogoUrl({ id: 1 } as TmdbDetails)).toBeNull();
    });

    it('caches only the logo the page shows', () => {
        const trimmed = trimDetailsForCache({
            id: 1,
            images: {
                logos: [
                    { file_path: '/plain.png', iso_639_1: null },
                    { file_path: '/en.png', iso_639_1: 'en' },
                ],
                backdrops: [{ file_path: '/wide.jpg' }],
            },
        } as unknown as TmdbDetails);
        expect(trimmed.images).toEqual({
            logos: [{ file_path: '/en.png', iso_639_1: 'en' }],
        });
        expect(tmdbLogoUrl(trimmed)).toBe(
            'https://image.tmdb.org/t/p/w500/en.png'
        );
    });
});
