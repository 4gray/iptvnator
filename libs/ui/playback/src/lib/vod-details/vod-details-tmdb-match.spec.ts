import {
    createStalkerVodItem,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import { vodDetailsTmdbMatch } from './vod-details-tmdb-match';

function stalkerMovie(
    info: Record<string, unknown> = {},
    playlistId = 'portal-1'
): VodDetailsItem {
    return createStalkerVodItem(
        {
            id: ' 42 ',
            cmd: '/media/file_42.mpg',
            info: { name: 'Night Ferry', ...info },
        } as unknown as Parameters<typeof createStalkerVodItem>[0],
        playlistId
    );
}

const xtreamMovie = (tmdbId?: string) =>
    ({
        type: 'xtream',
        playlistId: 'source-1',
        vodId: 7,
        data: {
            info: { name: 'Night Ferry', tmdb_id: tmdbId },
            movie_data: { stream_id: 7, name: 'Night Ferry' },
        },
    }) as unknown as VodDetailsItem;

describe('vodDetailsTmdbMatch', () => {
    it('names a Stalker movie by portal, catalog and trimmed id', () => {
        expect(
            vodDetailsTmdbMatch(stalkerMovie({ tmdb_id: 77 }), 'Night Ferry')
        ).toEqual({
            identity: {
                provider: 'stalker',
                catalog: 'vod',
                playlistId: 'portal-1',
                mediaType: 'movie',
                itemId: '42',
            },
            title: 'Night Ferry',
            tmdbId: 77,
        });
    });

    it('stores a movie TMDB knows as a series under TV', () => {
        const match = vodDetailsTmdbMatch(
            stalkerMovie({ tmdb_media_type: 'tv' }),
            'Night Ferry'
        );
        expect(match?.identity.mediaType).toBe('tv');
        expect(match?.tmdbId).toBeNull();
    });

    it('names an Xtream movie without a catalog', () => {
        const match = vodDetailsTmdbMatch(xtreamMovie('55'), 'Night Ferry');
        expect(match?.identity).toEqual({
            provider: 'xtream',
            playlistId: 'source-1',
            mediaType: 'movie',
            itemId: '7',
        });
        expect(match?.tmdbId).toBe(55);
        expect(vodDetailsTmdbMatch(xtreamMovie(), 'x')?.tmdbId).toBeNull();
    });

    it('is null when no source names the movie', () => {
        expect(vodDetailsTmdbMatch(stalkerMovie({}, ''), 'x')).toBeNull();
    });
});
