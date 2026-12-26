import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database.types';
import { saveM3uDocumentMeta } from './m3u-document-meta.operations';
import { getM3uFavoritesDocument } from './m3u-favorites-document.operations';
import { getAppPlaylist, upsertAppPlaylist } from './playlist.operations';

interface StoredChannel {
    id?: string;
    url?: string;
    name: string;
}
interface Document {
    favorites: unknown[];
    updateDate?: number;
    playlist: { items: StoredChannel[] };
}

const url = (name: string) => `https://streams.example.test/${name}`;
const channel = (id: string, stream = id): StoredChannel => ({
    id,
    url: url(stream),
    name: `Channel ${id}`,
});

/** How the Favorites page resolves the favorites of a playlist document. */
function pageRows({ favorites, playlist }: Document) {
    const byFavoriteId = new Map<string, StoredChannel>();
    for (const item of playlist.items) {
        if (item.url?.trim()) byFavoriteId.set(item.url.trim(), item);
        if (item.id?.trim()) byFavoriteId.set(item.id.trim(), item);
    }
    const seenUrls = new Set<string>();
    return favorites.flatMap((favorite, position) => {
        const item = byFavoriteId.get(String(favorite).trim());
        if (!item?.url || seenUrls.has(item.url)) return [];
        seenUrls.add(item.url);
        return [{ item, position }];
    });
}

describe('M3U favorites document', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    const store = (favorites: unknown[], items: unknown) =>
        upsertAppPlaylist(db, {
            _id: 'list',
            title: 'Synthetic list',
            url: 'https://lists.example.test/a.m3u',
            updateDate: 100,
            autoRefresh: false,
            favorites,
            playlist: { header: { raw: '#EXTM3U' }, items },
        });
    const read = async () => ({
        whole: (await getAppPlaylist(db, 'list')) as unknown as Document,
        cut: (await getM3uFavoritesDocument(db, 'list')) as unknown as Document,
    });

    const listed = [
        channel('a'),
        channel('b'),
        // One stream listed twice, with another channel in between.
        channel('twice-1', 'twice'),
        channel('c'),
        channel('twice-2', 'twice'),
        { name: 'No address', id: 'no-url' },
        { name: 'No id', url: url('no-id') },
        { ...channel('spaced'), id: ' spaced ', url: ` ${url('spaced')} ` },
    ];

    it.each<[string, unknown[], string[], number[]]>([
        [
            'by URL and by id, in favorites order',
            [url('c'), 'a'],
            ['Channel c', 'Channel a'],
            [0, 1],
        ],
        [
            'a URL listed twice as its last entry',
            [url('twice')],
            ['Channel twice-2'],
            [0],
        ],
        [
            'an entry of such a URL by its id',
            ['twice-1', url('twice'), 'twice-2'],
            ['Channel twice-1'],
            [0],
        ],
        [
            'the URL before the id of its first entry',
            [url('twice'), 'twice-1'],
            ['Channel twice-2'],
            [0],
        ],
        [
            'a repeated favorite once, and later ones at their index',
            [url('a'), 'a', url('a'), url('b')],
            ['Channel a', 'Channel b'],
            [0, 3],
        ],
        [
            'nothing for favorites missing from the playlist',
            ['gone', url('b'), url('gone')],
            ['Channel b'],
            [1],
        ],
        ['nothing for a channel without a URL', ['no-url'], [], []],
        [
            'channels without an id and with surrounding spaces',
            [url('no-id'), ` ${url('spaced')}`, 'spaced'],
            ['No id', 'Channel spaced'],
            [0, 1],
        ],
        [
            'around blank and non-text favorites',
            ['', 7, null, url('a')],
            ['Channel a'],
            [3],
        ],
    ])('resolves %s', async (_name, favorites, names, positions) => {
        await store(favorites, listed);

        const { whole, cut } = await read();

        expect(whole.playlist.items).toHaveLength(listed.length);
        const rows = pageRows(cut);
        expect(rows).toEqual(pageRows(whole));
        expect(rows.map(({ item }) => item.name)).toEqual(names);
        expect(rows.map(({ position }) => position)).toEqual(positions);
    });

    it('leaves out every other channel and keeps the date', async () => {
        await store([url('b')], [channel('a'), channel('b'), channel('c')]);

        expect(await getM3uFavoritesDocument(db, 'list')).toEqual({
            favorites: [url('b')],
            updateDate: 100,
            playlist: { items: [channel('b')] },
        });
    });

    it('reads favorites that were saved without the channels', async () => {
        await store([url('a')], [channel('a'), channel('b')]);
        const { playlist: _channels, ...fields } = (await read())
            .whole as unknown as Record<string, unknown>;
        await saveM3uDocumentMeta(db, { ...fields, favorites: ['b'] });

        const { whole, cut } = await read();

        expect(cut.favorites).toEqual(['b']);
        expect(pageRows(cut)).toEqual(pageRows(whole));
        expect(pageRows(cut)).toHaveLength(1);
    });

    it('covers neither a missing playlist nor one without a channel list', async () => {
        expect(await getM3uFavoritesDocument(db, 'gone')).toBeNull();
        await store(['a'], 'not a list');
        expect(await getM3uFavoritesDocument(db, 'list')).toBeNull();
    });
});
