import {
    createStalkerVodItem,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import { buildStalkerSelectedVodItem } from '@iptvnator/portal/stalker/data-access';
import { stalkerVodMovie } from './stalker-vod-movie';

type StalkerRow = Parameters<typeof createStalkerVodItem>[0];

function movie(
    row: Record<string, unknown> = {},
    info: Record<string, unknown> = {}
): VodDetailsItem {
    return createStalkerVodItem(
        {
            id: '42',
            cmd: '/media/file_42.mpg',
            category_id: '3',
            info: { name: 'Night Ferry', releasedate: '2019-04-01', ...info },
            ...row,
        } as unknown as StalkerRow,
        'portal-1'
    );
}

const PORTAL = { id: 'portal-1', name: 'Living room' };

describe('stalkerVodMovie', () => {
    it('describes the page copy with the row its stream needs', () => {
        expect(stalkerVodMovie(movie(), PORTAL)).toMatchObject({
            playlistId: 'portal-1',
            playlistName: 'Living room',
            contentId: 42,
            title: 'Night Ferry',
            year: 2019,
            stalker: {
                providerId: '42',
                categoryId: '3',
                item: { cmd: '/media/file_42.mpg' },
            },
        });
    });

    it('searches by the words of the portal, not by those TMDB put there', () => {
        const enriched = movie(
            {},
            {
                name: 'Nachtfähre',
                releasedate: '2020-01-01',
                tmdb_id: 77,
                tmdb_provider_info: {
                    name: 'Night Ferry',
                    releasedate: '2019-04-01',
                },
            }
        );
        expect(stalkerVodMovie(enriched, PORTAL)).toMatchObject({
            title: 'Night Ferry',
            year: 2019,
            tmdbId: 77,
        });
    });

    it('keeps the name the portal lists the movie under', () => {
        const row = buildStalkerSelectedVodItem({
            id: '42',
            name: 'Ночной паром',
            o_name: 'Night Ferry',
        } as Parameters<typeof buildStalkerSelectedVodItem>[0]);
        const open = (selected: typeof row) =>
            stalkerVodMovie(createStalkerVodItem(selected, 'portal-1'), PORTAL);
        const names = { title: 'Night Ferry', catalogTitle: 'Ночной паром' };

        expect(open(row)).toMatchObject(names);
        // The page normalizes the selected movie once more.
        expect(open(buildStalkerSelectedVodItem(row))).toMatchObject(names);
        expect(stalkerVodMovie(movie(), PORTAL)?.catalogTitle).toBeUndefined();
    });

    it('drops the id of a series match and the "vod" stand-in category', () => {
        const row = movie(
            { category_id: 'vod' },
            { tmdb_id: 77, tmdb_media_type: 'tv' }
        );
        const found = stalkerVodMovie(row, PORTAL);
        expect(found?.tmdbId).toBeNull();
        expect(found?.stalker?.categoryId).toBeNull();
    });

    it('takes the year from the title, and from TMDB when the portal has none', () => {
        const titled = movie(
            {},
            { name: 'Night Ferry (2018)', releasedate: '' }
        );
        expect(stalkerVodMovie(titled, PORTAL)?.year).toBe(2018);

        const enriched = movie(
            {},
            {
                releasedate: '2020-01-01',
                tmdb_provider_info: { name: '', releasedate: '' },
            }
        );
        expect(stalkerVodMovie(enriched, PORTAL)).toMatchObject({
            title: 'Night Ferry',
            year: 2020,
        });
    });

    it('calls a portal without a name by its id', () => {
        const unnamed = { id: 'portal-1', name: ' ' };
        expect(stalkerVodMovie(movie(), unnamed)?.playlistName).toBe(
            'portal-1'
        );
    });

    it.each([
        ['no movie', null, PORTAL],
        ['no portal', movie(), null],
        ['a movie of another portal', movie(), { id: 'portal-2' }],
        ['an id that is no number', movie({ id: 'abc' }), PORTAL],
        ['an unsafe id', movie({ id: '99999999999999999999' }), PORTAL],
        ['no title', movie({}, { name: ' ' }), PORTAL],
    ])('finds nothing to search for with %s', (_case, item, playlist) => {
        expect(stalkerVodMovie(item, playlist)).toBeNull();
    });
});
