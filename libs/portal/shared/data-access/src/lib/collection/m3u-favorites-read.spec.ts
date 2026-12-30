import { defer, of, throwError } from 'rxjs';
import type { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { M3U_FAVORITES_READ_KILL_SWITCH_KEY } from './m3u-favorites-read';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';

const url = (name: string) => `https://streams.example.test/${name}`;
const channel = (id: string, stream = id) =>
    ({
        id,
        url: url(stream),
        name: `Channel ${id}`,
        tvg: { id, name: '', logo: '', url: '', rec: '' },
    }) as Channel;

const FAVORITES = [url('twice'), 'a', 'gone', 'twice-1', url('b')];
const ITEMS = [
    channel('a'),
    channel('twice-1', 'twice'),
    channel('other'),
    channel('b'),
    channel('twice-2', 'twice'),
];

/** The service with two M3U sources that hold the same channels. */
function setup() {
    const source = (id: string) => ({
        _id: id,
        title: `Source ${id}`,
        favorites: FAVORITES,
    });
    const getPlaylistById = jest.fn((id: string) =>
        of({ ...source(id), playlist: { items: ITEMS } })
    );
    // The database answer: every channel a favorite can stand for.
    const getM3uFavoritesDocument = jest.fn((_id: string): unknown =>
        of({
            favorites: FAVORITES,
            playlist: { items: ITEMS.filter(({ id }) => id !== 'other') },
        })
    );
    const active = jest.fn(() => false);
    const project = jest.fn(async (playlist: object) => playlist);
    const service: UnifiedFavoritesDataService = Object.assign(
        Object.create(UnifiedFavoritesDataService.prototype),
        {
            favoriteSync: { active, project },
            playlistsService: { getPlaylistById, getM3uFavoritesDocument },
            getAllMeta: async () =>
                [source('one'), source('two')] as PlaylistMeta[],
            getPlaylistMeta: async (id: string) => source(id) as PlaylistMeta,
        }
    );
    return {
        load: () => service.getFavorites('playlist', 'one', 'm3u'),
        service,
        getPlaylistById,
        getM3uFavoritesDocument,
        active,
        project,
    };
}

describe('M3U favorites read', () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('builds the same rows without loading the whole playlist', async () => {
        const f = setup();

        const rows = await f.load();

        expect(f.getPlaylistById).not.toHaveBeenCalled();
        expect(rows.map(({ name, position }) => [name, position])).toEqual([
            ['Channel twice-2', 0],
            ['Channel a', 1],
            ['Channel b', 4],
        ]);
        localStorage.setItem(M3U_FAVORITES_READ_KILL_SWITCH_KEY, 'off');
        expect(await f.load()).toEqual(rows);
        expect(f.getPlaylistById).toHaveBeenCalledTimes(1);
        expect(f.getM3uFavoritesDocument).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['is not available', () => of(null)],
        ['fails', () => throwError(() => new Error('worker'))],
    ])('reads the playlist when the short read %s', async (_name, answer) => {
        const expected = await setup().load();
        const f = setup();
        f.getM3uFavoritesDocument.mockImplementation(answer);

        expect(await f.load()).toEqual(expected);
        expect(f.getPlaylistById).toHaveBeenCalledTimes(1);
    });

    it('projects the whole playlist while favorites are shared', async () => {
        const f = setup();
        f.active.mockReturnValue(true);
        f.project.mockImplementation(async (playlist) => ({
            ...playlist,
            favorites: ['other'],
        }));

        expect((await f.load()).map(({ name }) => name)).toEqual([
            'Channel other',
        ]);
        expect(f.getM3uFavoritesDocument).not.toHaveBeenCalled();
    });

    it('honours sharing that was switched on during the short read', async () => {
        const f = setup();
        f.getM3uFavoritesDocument.mockImplementation(() => {
            f.active.mockReturnValue(true);
            return of({ favorites: ['a'], playlist: { items: [ITEMS[0]] } });
        });
        f.project.mockImplementation(async (playlist) => ({
            ...playlist,
            favorites: ['other'],
        }));

        expect((await f.load()).map(({ name }) => name)).toEqual([
            'Channel other',
        ]);
    });

    it('keeps the whole read for a membership check', async () => {
        const f = setup();
        await f.service.getPlaylistFavoritesForMembership('one', 'm3u');
        expect(f.getPlaylistById).toHaveBeenCalledTimes(1);
        expect(f.getM3uFavoritesDocument).not.toHaveBeenCalled();

        f.getPlaylistById.mockReturnValue(
            throwError(() => new Error('offline')) as never
        );
        await expect(
            f.service.getPlaylistFavoritesForMembership('one', 'm3u')
        ).rejects.toThrow('offline');
    });

    it('reads one playlist after the other', async () => {
        const f = setup();
        let running = 0;
        let most = 0;
        f.getM3uFavoritesDocument.mockImplementation(() =>
            defer(async () => {
                most = Math.max(most, ++running);
                await new Promise((resolve) => setTimeout(resolve));
                running--;
                return null;
            })
        );

        await f.service['getM3uFavorites']();

        expect(f.getM3uFavoritesDocument.mock.calls).toEqual([
            ['one'],
            ['two'],
        ]);
        expect(most).toBe(1);
    });

    it('stays on when the switch cannot be read', async () => {
        const f = setup();
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        await f.load();
        expect(f.getPlaylistById).not.toHaveBeenCalled();
    });
});
