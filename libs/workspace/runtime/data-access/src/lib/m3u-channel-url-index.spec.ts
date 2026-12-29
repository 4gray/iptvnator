import { webcrypto } from 'node:crypto';
import type { Channel, Playlist } from '@iptvnator/shared/interfaces';
import {
    buildPlaylistRow,
    parseAppPlaylist,
} from '@iptvnator/shared/database/app-playlist';
import type { Playlist as PlaylistRow } from '@iptvnator/shared/database/schema';
import type { FavoritesSyncClient } from '@iptvnator/services/favorites-sync';
import {
    favoriteReferenceKey,
    m3uFavoriteReference,
    type FavoriteEntry,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    applyHistoryOperation,
    emptyHistoryState,
} from '@iptvnator/shared/interfaces/history-sync';
import type { HistorySyncClient } from '@iptvnator/shared/sync/history';
import { FavoritesM3uCatalog } from './favorites-m3u-catalog';
import { FavoritesPlaylistAdapter } from './favorites-playlist-adapter';
import { HistoryPlaylistAdapter } from './history-playlist-adapter';
import { M3uChannelUrlIndex } from './m3u-channel-url-index';

type TestChannel = { url: string; name: string; tvg?: Partial<Channel['tvg']> };

const url = (n: number | string) => `https://streams.example/${n}`;
const channel = (n: number | string): TestChannel => ({
    url: url(n),
    name: `Synthetic ${n}`,
});
const channels = (count: number) =>
    Array.from({ length: count }, (_, n) => channel(n));

function document(
    items: TestChannel[],
    { id = 'source', revision = '"1"', updateDate = 1 } = {}
) {
    return {
        _id: id,
        title: 'Synthetic source',
        url: 'https://lists.example/list.m3u',
        count: items.length,
        updateDate,
        sourceSyncRevision: revision,
        playlist: { items },
    };
}

/** Desktop rows as the database worker answers them; `meta` never reads the payload. */
function rows(source: ReturnType<typeof document>) {
    const row = {
        dateCreated: null,
        ...buildPlaylistRow(source),
    } as PlaylistRow;
    return {
        full: () => parseAppPlaylist(row) as unknown as Playlist,
        meta: () =>
            parseAppPlaylist({ ...row, payload: null }) as unknown as Playlist,
    };
}

async function references(...urls: string[]) {
    return Promise.all(urls.map((value) => m3uFavoriteReference(value)));
}

/** Both adapters over the shared catalog, answering the URLs they project. */
const adapters = {
    favorites: async (read: () => Playlist, urls: string[]) => {
        const entries = (await references(...urls)).map(
            (content) =>
                ({
                    address: { sourceIncarnation: 'first', content },
                    record: { state: { member: true } },
                }) as unknown as FavoriteEntry
        );
        const client = {
            scope: 'shared',
            contexts: new Map(),
            entries: async () => entries,
        } as unknown as FavoritesSyncClient;
        const catalog = new FavoritesM3uCatalog(
            async () => read(),
            () => 'first'
        );
        const adapter = new FavoritesPlaylistAdapter(
            client,
            () => true,
            (source) => catalog.resolve(source)
        );
        return async (source: Playlist) =>
            (await adapter.project(source)).favorites as string[];
    },
    history: async (read: () => Playlist, urls: string[]) => {
        const project = await historyProjection(read, urls);
        return async (source: Playlist) =>
            (await project(source)).map((item) => item.url);
    },
};

async function historyProjection(read: () => Playlist, urls: string[]) {
    let state = emptyHistoryState();
    for (const [index, reference] of (await references(...urls)).entries())
        state = applyHistoryOperation(state, {
            kind: 'touch',
            reference,
            operationId: `synthetic-${index}`,
            deviceId: 'synthetic-device',
            baseRevision: state.revision,
            viewedAt: urls.length - index,
        }).state;
    const client = {
        personalScope: 'shared',
        contexts: new Map(),
        state: async () => state,
        current: () => undefined,
    } as unknown as HistorySyncClient;
    const catalog = new FavoritesM3uCatalog(
        async () => read(),
        () => 'first'
    );
    const adapter = new HistoryPlaylistAdapter(client, (source) =>
        catalog.resolve(source)
    );
    return async (source: Playlist) =>
        (await adapter.project(source)).recentlyViewed as unknown as {
            url: string;
            title: string;
            poster_url?: string;
        }[];
}

let digest: jest.SpyInstance;
beforeAll(() =>
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: webcrypto,
    })
);
beforeEach(() => {
    digest = jest.spyOn(webcrypto.subtle, 'digest');
});
afterEach(() => jest.restoreAllMocks());

describe.each(['favorites', 'history'] as const)(
    'M3U channel URL index in the %s adapter',
    (kind) => {
        it('hashes the channels once while full and metadata rows alternate', async () => {
            const { full, meta } = rows(document(channels(20)));
            expect(full().sourceSyncRevision).toBe('"1"');
            expect(meta().sourceSyncRevision).toBeUndefined();
            expect(meta().playlist?.items).toBeUndefined();
            const project = await adapters[kind](full, [url(3)]);
            digest.mockClear();
            expect(await project(full())).toEqual([url(3)]);
            expect(digest).toHaveBeenCalledTimes(20);
            digest.mockClear();
            for (const read of [meta, full, meta, full])
                expect(await project(read())).toEqual([url(3)]);
            expect(digest).not.toHaveBeenCalled();
        });

        it('hashes changed URLs of a new revision that keeps its date', async () => {
            const before = rows(document(channels(2)));
            const after = rows(
                document([channel(0), channel('new')], { revision: '"2"' })
            );
            const project = await adapters[kind](after.full, [
                url(1),
                url('new'),
            ]);
            expect(await project(before.full())).toEqual([url(1)]);
            expect(await project(after.full())).toEqual([url('new')]);
            expect(await project(after.meta())).toEqual([url('new')]);
        });

        it('returns a channel written under an unchanged revision, date and count', async () => {
            const before = rows(document(channels(2)));
            const after = rows(document([channel(0), channel('new')]));
            let stored = before;
            const project = await adapters[kind](
                () => stored.full(),
                [url(1), url('new')]
            );
            // The catalog keeps the channels of its first metadata read.
            expect(await project(before.meta())).toEqual([url(1)]);
            stored = after;
            expect(await project(after.full())).toEqual([url('new')]);
            expect(await project(after.meta())).toEqual([url(1)]);
            expect(await project(after.full())).toEqual([url('new')]);
        });

        it('keeps the index of each source', async () => {
            const first = rows(document(channels(3)));
            const second = rows(document(channels(4), { id: 'other' }));
            const project = await adapters[kind](first.full, [url(0)]);
            await project(first.full());
            await project(second.full());
            digest.mockClear();
            await project(first.full());
            await project(second.full());
            expect(digest).not.toHaveBeenCalled();
        });

        it('hashes no channels when nothing refers to an M3U channel', async () => {
            const { full } = rows(document(channels(5)));
            const project = await adapters[kind](full, []);
            digest.mockClear();
            expect(await project(full())).toEqual([]);
            expect(digest).not.toHaveBeenCalled();
        });

        it('answers overlapping builds from their own channels', async () => {
            const first = rows(document([channel(0), channel('first')]));
            const second = rows(document([channel(0), channel('second')]));
            const project = await adapters[kind](first.full, [
                url('first'),
                url('second'),
            ]);
            expect(
                await Promise.all([
                    project(first.full()),
                    project(second.full()),
                    project(first.full()),
                ])
            ).toEqual([[url('first')], [url('second')], [url('first')]]);
        });
    }
);

it('shows the current name and logo in history without hashing unchanged URLs', async () => {
    const before = rows(document(channels(2)));
    const renamed = {
        ...channel(1),
        name: 'Synthetic renamed',
        tvg: { logo: 'https://artwork.example/new.svg' },
    };
    const after = rows(document([channel(0), renamed], { revision: '"2"' }));
    const project = await historyProjection(after.full, [url(1)]);
    expect(await project(before.full())).toMatchObject([
        { title: 'Synthetic 1' },
    ]);
    digest.mockClear();
    expect(await project(after.full())).toMatchObject([
        {
            title: 'Synthetic renamed',
            poster_url: 'https://artwork.example/new.svg',
        },
    ]);
    expect(digest).not.toHaveBeenCalled();
});

describe('M3uChannelUrlIndex', () => {
    const source = (items: Partial<TestChannel>[]) =>
        ({ _id: 'source', playlist: { items } }) as unknown as Playlist;
    const key = async (value: string) =>
        favoriteReferenceKey(await m3uFavoriteReference(value));

    it('follows reordered channels and lets the last duplicate win', async () => {
        const index = new M3uChannelUrlIndex();
        const items = [
            { ...channel(0), name: 'Synthetic first copy' },
            channel(1),
            { ...channel(0), name: 'Synthetic last copy' },
        ];
        const wanted = await key(url(0));
        expect((await index.lookup(source(items)))(wanted)?.name).toBe(
            'Synthetic last copy'
        );
        const reordered = [items[2], items[0], items[1]];
        digest.mockClear();
        const find = await index.lookup(source(reordered));
        expect(digest).toHaveBeenCalledTimes(3);
        expect(find(wanted)?.name).toBe('Synthetic first copy');
        expect(find(await key(url(1)))?.name).toBe('Synthetic 1');
    });

    it('skips channels without a URL and notices one that gains it', async () => {
        const index = new M3uChannelUrlIndex();
        const empty = { name: 'Synthetic without URL' };
        const wanted = await key(url(1));
        const before = await index.lookup(source([channel(0), empty]));
        expect(before(wanted)).toBeUndefined();
        const after = await index.lookup(
            source([channel(0), { ...empty, url: url(1) }])
        );
        expect(after(wanted)?.name).toBe('Synthetic without URL');
        const shorter = await index.lookup(source([channel(0)]));
        expect(shorter(wanted)).toBeUndefined();
    });

    it('shares one build between overlapping reads and retries a failed one', async () => {
        const index = new M3uChannelUrlIndex();
        const wanted = await key(url(0));
        digest.mockClear();
        digest.mockRejectedValueOnce(new Error('Synthetic digest failure'));
        const failed = await Promise.allSettled([
            index.lookup(source([channel(0)])),
            index.lookup(source([channel(0)])),
        ]);
        expect(failed.map((result) => result.status)).toEqual([
            'rejected',
            'rejected',
        ]);
        expect(digest).toHaveBeenCalledTimes(1);
        const find = await index.lookup(source([channel(0)]));
        expect(find(wanted)?.name).toBe('Synthetic 0');
        expect(digest).toHaveBeenCalledTimes(2);
    });

    it('reads channels kept at the top level and accepts a row without any', async () => {
        const index = new M3uChannelUrlIndex();
        const wanted = await key(url(0));
        const topLevel = { _id: 'source', items: [channel(0)] };
        const find = await index.lookup(topLevel as unknown as Playlist);
        expect(find(wanted)?.name).toBe('Synthetic 0');
        const none = await index.lookup({ _id: 'source' } as Playlist);
        expect(none(wanted)).toBeUndefined();
    });

    it('keeps the newer index when an older build fails late', async () => {
        const index = new M3uChannelUrlIndex();
        const wanted = await key(url(1));
        let fail!: (error: Error) => void;
        digest.mockReturnValueOnce(
            new Promise((_, reject) => {
                fail = reject;
            })
        );
        const older = index.lookup(source([channel(0)]));
        await index.lookup(source([channel(1)]));
        fail(new Error('Synthetic digest failure'));
        await expect(older).rejects.toThrow('Synthetic digest failure');
        digest.mockClear();
        const find = await index.lookup(source([channel(1)]));
        expect(find(wanted)?.name).toBe('Synthetic 1');
        expect(digest).not.toHaveBeenCalled();
    });
});
