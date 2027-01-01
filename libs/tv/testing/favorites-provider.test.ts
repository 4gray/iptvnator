import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    hydrateStalkerFavorite,
    favoriteContextKey,
    mergeFavoriteSource,
    queueFavorite,
    pendingFavorites,
    commitFavoriteResult,
    favoriteItems,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
    createProvider,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import {
    m3uFavoriteReference,
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import type { Source } from '@iptvnator/tv/util';
import {
    source as linkedSource,
    context,
    sharedData,
    liveItem,
} from './favorites-fixture';
const source: Source = {
    id: 'tv',
    libraryId: 'server',
    provider: 'stalker',
    name: 'Synthetic portal',
    url: 'https://portal.example',
    full: false,
};
const address: FavoriteAddress = {
    instanceId: 'instance',
    scope: 'shared',
    sourceId: 'server',
    sourceIncarnation: 'first',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};
const signal = () => new AbortController().signal;

test('received Stalker favorites resolve a local command by typed ID, never by title', async () => {
    const item = resolveFavoriteMedia(source, address, {
        title: 'Synthetic channel',
    })!;
    const hydrated = await hydrateStalkerFavorite(
        item,
        async () => ({
            js: {
                data: [
                    {
                        id: '43',
                        name: item.title,
                        cmd: 'https://stream.example/wrong',
                    },
                    {
                        id: '42',
                        name: 'Renamed channel',
                        cmd: 'https://stream.example/right',
                    },
                ],
                total_items: 2,
                max_page_items: 2,
            },
        }),
        signal()
    );
    assert.equal(hydrated.raw.cmd, 'https://stream.example/right');
    assert.equal(hydrated.id, item.id);
});

test('Stalker playback resolves received commands without changing local playback', async () => {
    class Gateway extends ProviderTransport {
        override async request(
            _source: Source,
            _route: 'stalker' | 'xtream' | 'parse',
            params: Record<string, string | number>
        ) {
            if (params.action === 'get_ordered_list')
                return {
                    js: {
                        data: [
                            { id: '42', cmd: 'https://stream.example/live' },
                        ],
                        total_items: 1,
                        max_page_items: 1,
                    },
                };
            return { js: { cmd: 'https://stream.example/live' } };
        }
    }
    const provider = createProvider(
        source,
        new Gateway('https://backend.example'),
        async () => undefined,
        undefined
    );
    try {
        const item = resolveFavoriteMedia(source, address)!;
        assert.equal(
            (await provider.resolve(item, signal())).url,
            'https://stream.example/live'
        );
    } finally {
        provider.dispose();
    }
});

test('URL M3U favorites resolve through the receiving TV gateway', async () => {
    const m3u: Source = {
        ...source,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const content = await m3uFavoriteReference('https://stream.example/live');
    const key = { ...address, content };
    class Gateway extends ProviderTransport {
        calls = 0;
        override async request() {
            this.calls++;
            return {
                playlist: {
                    items: [
                        {
                            url: 'https://stream.example/live',
                            name: 'Synthetic channel',
                        },
                    ],
                },
            };
        }
    }
    const gateway = new Gateway('https://backend.example');
    const media = await resolveFavoriteEntries(
        m3u,
        [{ address: key, state: { revision: 1, member: true } }],
        gateway,
        signal()
    );
    assert.equal(gateway.calls, 1);
    assert.equal(
        media.get(favoriteAddressKey(key))?.raw.url,
        'https://stream.example/live'
    );
});

test('received Stalker favorites can be found after page 20 when the saved title changed', async () => {
    const item = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'stalker', kind: 'live', id: '201' },
        },
        { title: 'Old synthetic title' }
    )!;
    const pages: number[] = [];
    const result = await hydrateStalkerFavorite(
        item,
        async (params) => {
            const page = Number(params.p);
            if (params.search)
                return { js: { data: [], total_items: 0, max_page_items: 10 } };
            pages.push(page);
            return {
                js: {
                    data: Array.from({ length: 10 }, (_, index) => ({
                        id: String((page - 1) * 10 + index + 1),
                        name: 'Renamed synthetic channel',
                        cmd: 'https://stream.example/live',
                    })),
                    total_items: 210,
                    max_page_items: 10,
                },
            };
        },
        signal()
    );
    assert.equal(result.raw.id, '201');
    assert.equal(pages.at(-1), 21);
});

test('Stalker lookup stops when a portal repeats a page without a total', async () => {
    const item = resolveFavoriteMedia(source, address)!;
    let calls = 0;
    await assert.rejects(
        hydrateStalkerFavorite(
            item,
            async () => {
                calls++;
                if (calls > 2) throw new Error('Repeated page was not stopped');
                return {
                    js: {
                        data: [
                            { id: '43', cmd: 'https://stream.example/other' },
                        ],
                        max_page_items: 1,
                    },
                };
            },
            signal()
        ),
        /not available/
    );
    assert.equal(calls, 2);
});

test('unavailable M3U metadata does not block received or queued removals', async () => {
    const m3u: Source = {
        ...linkedSource,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const ctx = { ...context, provider: 'm3u' as const };
    const url = 'https://stream.example/live';
    const item = {
        ...liveItem,
        providerId: url,
        raw: { url, name: liveItem.title },
    };
    const content = await m3uFavoriteReference(url);
    const initial = sharedData({
        sources: [m3u],
        favorites: [item],
        sharedFavoriteContexts: {
            [favoriteContextKey('inst-1', m3u.libraryId!)]: ctx,
        },
    });
    const added = queueFavorite(
        initial,
        m3u,
        item,
        true,
        ctx,
        content,
        initial.favoritesConsent,
        initial.favoritesDeviceId
    );
    const key = favoriteAddressKey(added.entry.address);
    const present = { revision: 1, member: true };
    const baseline = commitFavoriteResult(
        added.data,
        key,
        added.entry.record.pending[0].operation.operationId,
        { status: 'applied', state: present }
    ).data;
    class UnavailableGateway extends ProviderTransport {
        override async request(): Promise<never> {
            throw new Error('Synthetic playlist outage');
        }
    }
    const removed = { revision: 2, member: false };
    const serverRows = [{ address: added.entry.address, state: removed }];
    const media = await resolveFavoriteEntries(
        m3u,
        serverRows,
        new UnavailableGateway('https://backend.example'),
        signal()
    );
    const received = mergeFavoriteSource(baseline, m3u, ctx, serverRows, media);
    assert.deepEqual(favoriteItems(received), []);
    assert.deepEqual(received.favorites, [item]);
    const queued = queueFavorite(
        baseline,
        m3u,
        item,
        false,
        ctx,
        content,
        baseline.favoritesConsent,
        baseline.favoritesDeviceId
    );
    const refreshed = mergeFavoriteSource(
        queued.data,
        m3u,
        ctx,
        [{ address: added.entry.address, state: present }],
        media
    );
    assert.equal(pendingFavorites(refreshed).length, 1);
    const delivered = commitFavoriteResult(
        refreshed,
        key,
        queued.entry.record.pending[0].operation.operationId,
        { status: 'applied', state: removed }
    ).data;
    assert.equal(pendingFavorites(delivered).length, 0);
    assert.deepEqual(favoriteItems(delivered), []);
});

test('a first M3U sync matches a server removal to retained local URLs during a parser outage', async () => {
    const m3u: Source = {
        ...linkedSource,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const ctx = { ...context, provider: 'm3u' as const };
    const url = 'https://stream.example/live';
    const item = {
        ...liveItem,
        providerId: url,
        raw: { url, name: liveItem.title },
    };
    const data = sharedData({
        sources: [m3u],
        favorites: [item],
        sharedFavoriteContexts: {
            [favoriteContextKey('inst-1', m3u.libraryId!)]: ctx,
        },
    });
    const row = {
        address: {
            instanceId: 'inst-1',
            scope: 'shared' as const,
            sourceId: ctx.sourceId,
            sourceIncarnation: ctx.sourceIncarnation,
            content: await m3uFavoriteReference(url),
        },
        state: { revision: 1, member: false },
    };
    class UnavailableGateway extends ProviderTransport {
        override async request(): Promise<never> {
            throw new Error('Synthetic playlist outage');
        }
    }
    const media = await resolveFavoriteEntries(
        m3u,
        [row],
        new UnavailableGateway('https://backend.example'),
        signal(),
        data.favorites
    );
    const received = mergeFavoriteSource(data, m3u, ctx, [row], media);
    assert.deepEqual(favoriteItems(received), []);
    assert.deepEqual(received.favorites, [item]);
    assert.equal(
        received.sharedFavorites[favoriteAddressKey(row.address)].media?.id,
        item.id
    );
});
