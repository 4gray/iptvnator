import { TMDB_IMAGE_BASE_URL } from '@iptvnator/shared/tmdb';
import {
    resolveStalkerArtwork,
    stalkerArtworkCandidates,
    stalkerCoverMatch,
} from './stalker-artwork.utils';

describe('Stalker artwork', () => {
    it('resolves usable portal fields before a metadata fallback', () => {
        const candidates = stalkerArtworkCandidates({
            cover: 'null',
            screenshot_uri: 'file:///ignore.jpg',
            logo: 'images/3.jpg',
            poster_url: 'https://cdn.example.test/poster.jpg',
            info: { movie_image: 'https://cdn.example.test/fallback.jpg' },
        });
        expect(
            resolveStalkerArtwork('https://portal.example.test/api', ...candidates)
        ).toBe('https://portal.example.test/images/3.jpg');
    });

    it('retains the match only for the selected metadata artwork', () => {
        const url = TMDB_IMAGE_BASE_URL + '/w300/example.jpg';
        const item = { info: { movie_image: url, tmdb_id: 7 } };
        expect(stalkerCoverMatch(item, url)).toMatchObject({
            tmdbId: 7,
            mode: 'automatic',
        });
        expect(stalkerCoverMatch(item, url + '?variant=2')).toBeUndefined();
        expect(
            stalkerCoverMatch(
                { info: { ...item.info, tmdb_match_mode: 'manual' } },
                url
            )
        ).toMatchObject({ tmdbId: 7, mode: 'manual' });
    });
});
