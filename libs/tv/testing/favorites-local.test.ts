import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    disconnectLibrary,
    createProvider,
    favoriteDisplayKey,
    favoriteItems,
    mediaFavoriteReference,
    mergeFavoriteSource,
    queueFavorite,
    ProviderTransport,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
    restoreLocalFavoriteEdits,
    ServerFavorites,
    sameFavorite,
} from '@iptvnator/tv/data-access';
import type {
    FavoriteAddress,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    identity,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';

test('a refreshed Stalker removal survives switching back to local favorites', async () => {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'server-source',
        name: 'Synthetic portal',
        provider: 'stalker',
        url: 'https://portal.example',
    };
    const context: FavoriteSourceContext = {
        sourceId: 'server-source',
        sourceIncarnation: 'source-generation',
        provider: 'stalker',
    };
    const address: FavoriteAddress = {
        instanceId: 'test-server',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    };
    const channel: Media = {
        id: identity(source, 'live', 'live:1042'),
        sourceId: source.id,
        providerId: '1042',
        kind: 'live',
        title: 'Synthetic channel',
        raw: { id: '1042', stream_id: '42', origin: 'itv' },
    };
    const localOnly: Media = {
        ...channel,
        id: identity(source, 'live', 'live:local/only'),
        providerId: 'local/only',
        raw: { id: 'local/only', origin: 'itv' },
    };
    const data = {
        ...initialData(),
        sources: [source],
        favorites: [channel, localOnly],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        favoritesDeviceId: 'tv-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            url: 'https://library.example',
            token: '',
            instanceId: address.instanceId,
            lastSync: 0,
            originals: {},
        },
    };
    const webReference = stalkerFavoriteReference({
        id: '1042',
        stream_id: '42',
        favoriteContentType: 'itv',
    });
    assert(webReference);
    assert.deepEqual(
        await mediaFavoriteReference(channel, source),
        webReference
    );
    const webEntries = [
        {
            address: { ...address, content: webReference },
            state: { revision: 2, member: true },
        },
    ];
    const fromWeb = mergeFavoriteSource(
        data,
        source,
        context,
        webEntries,
        await resolveFavoriteEntries(source, webEntries)
    );
    const saved = favoriteItems(fromWeb).filter((item) =>
        sameFavorite(item, channel, 'stalker')
    );
    assert.equal(saved.length, 1);
    assert.deepEqual(
        await mediaFavoriteReference(saved[0], source),
        webReference
    );
    const pending = queueFavorite(
        data,
        source,
        channel,
        false,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    ).data;
    const entries = [{ address, state: { revision: 1, member: true } }];
    const media = await resolveFavoriteEntries(source, entries);
    const refreshed = mergeFavoriteSource(
        pending,
        source,
        context,
        entries,
        media
    );

    assert.notEqual([...media.values()][0].id, channel.id);
    assert.equal(
        Object.values(refreshed.sharedFavorites)[0].editMedia?.id,
        channel.id
    );
    assert.deepEqual(favoriteItems(refreshed), [localOnly]);
    assert.deepEqual(restoreLocalFavoriteEdits(refreshed).favorites, [
        localOnly,
    ]);
    assert.deepEqual(disconnectLibrary(refreshed).favorites, [localOnly]);
    assert.deepEqual(refreshed.favorites, [channel, localOnly]);
});

test('a Stalker series tombstone affects only its original series mode', async () => {
    const source: Source = {
        id: 'tv',
        libraryId: 'server-source',
        provider: 'stalker',
        name: 'Synthetic portal',
        url: 'https://portal.example',
    };
    const context: FavoriteSourceContext = {
        sourceId: 'server-source',
        sourceIncarnation: 'generation',
        provider: 'stalker',
    };
    const base = {
        instanceId: 'server',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
    } as const;
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        library: {
            instanceId: base.instanceId,
            url: 'https://library.example',
            token: '',
            originals: {},
            lastSync: 0,
        },
    };
    const entries = (['embedded', 'lazy'] as const).map((mode) => ({
        address: {
            ...base,
            content: {
                provider: 'stalker',
                kind: 'series',
                id: '42',
                mode,
            } as const,
        },
        state: {
            revision: 1,
            member: true,
            snapshot: { title: `Synthetic ${mode}` },
        },
    }));
    const active = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        await resolveFavoriteEntries(source, entries)
    );
    const [embedded, lazy] = favoriteItems(active);
    assert.equal(embedded.id, lazy.id);
    assert.notEqual(
        favoriteDisplayKey(embedded, 'stalker'),
        favoriteDisplayKey(lazy, 'stalker')
    );
    const removed = [{ ...entries[1], state: { revision: 2, member: false } }];
    const after = mergeFavoriteSource(
        active,
        source,
        context,
        removed,
        await resolveFavoriteEntries(source, removed)
    );
    assert.deepEqual(favoriteItems(after), [embedded]);
});

test('Stalker uses a complete title search to verify a typed favorite in a large catalog', async () => {
    const source: Source = {
        id: 'tv',
        libraryId: 'server-source',
        provider: 'stalker',
        name: 'Synthetic portal',
        url: 'https://portal.example',
        full: false,
    };
    const title = 'Synthetic film';
    const address: FavoriteAddress = {
        instanceId: 'server',
        scope: 'shared',
        sourceId: 'server-source',
        sourceIncarnation: 'generation',
        content: { provider: 'stalker', kind: 'movie', id: '42' },
    };
    const media = resolveFavoriteMedia(source, address, { title });
    assert(media);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels') return { js: [] };
        assert.equal(params.action, 'get_ordered_list');
        assert.equal(params.search, title);
        return {
            js: {
                total_items: 1,
                data: [
                    {
                        id: '42',
                        stream_id: '700',
                        name: title,
                        cmd: 'https://media.example/current',
                        use_http_tmp_link: 0,
                        wowza_tmp_link: 0,
                    },
                ],
            },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const detail = await provider.details(media, new AbortController().signal);
    assert.equal(detail.providerId, '42');
    const live = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'stalker', kind: 'live', id: '42' },
        },
        { title }
    );
    assert(live);
    assert.equal(
        (await provider.resolve(live, new AbortController().signal)).url,
        'https://media.example/current'
    );
});

test('a shared embedded Stalker series needs a provider command to open', async () => {
    const source: Source = {
        id: 'tv',
        libraryId: 'server-source',
        provider: 'stalker',
        name: 'Synthetic portal',
        url: 'https://portal.example',
        full: false,
    };
    const title = 'Synthetic series';
    const address: FavoriteAddress = {
        instanceId: 'server',
        scope: 'shared',
        sourceId: 'server-source',
        sourceIncarnation: 'generation',
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'embedded',
            id: '42',
        },
    };
    const media = resolveFavoriteMedia(source, address, {
        title,
        episodes: [1],
    });
    assert(media);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js: {
            total_items: 1,
            data: [
                {
                    id: '42',
                    name: title,
                    series: [1],
                    ...(!params.search
                        ? { cmd: 'https://media.example/current' }
                        : {}),
                },
            ],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const item = await provider.details(media, new AbortController().signal);
    assert.equal(item.raw.cmd, 'https://media.example/current');
});

test('cancelling a discovery response body does not persist an access refusal', async (t) => {
    const refusals: boolean[] = [];
    let reading!: () => void;
    const entered = new Promise<void>((resolve) => {
        reading = resolve;
    });
    t.mock.method(
        globalThis,
        'fetch',
        async (_input: RequestInfo | URL, init: RequestInit) => ({
            ok: true,
            json: () => {
                reading();
                return new Promise((_resolve, reject) => {
                    init.signal?.addEventListener(
                        'abort',
                        () => reject(init.signal?.reason),
                        { once: true }
                    );
                });
            },
        })
    );
    const server = new ServerFavorites(
        'https://library.example',
        '',
        'server',
        {
            refused: false,
            save: async (refused) => {
                refusals.push(refused);
            },
        }
    );
    const controller = new AbortController();
    const discovery = server.verify(controller.signal);
    await entered;
    controller.abort();
    await assert.rejects(discovery, { name: 'AbortError' });
    assert.deepEqual(refusals, []);
    assert.equal(server.canQueueOffline, true);
});

test('a sparse duplicate cannot override contradictory Xtream identity', async () => {
    const source: Source = {
        id: 'tv',
        libraryId: 'server-source',
        provider: 'xtream',
        name: 'Synthetic portal',
        url: 'https://portal.example',
    };
    const address: FavoriteAddress = {
        instanceId: 'server',
        scope: 'shared',
        sourceId: 'server-source',
        sourceIncarnation: 'generation',
        content: { provider: 'xtream', kind: 'movie', id: '42' },
    };
    const media = resolveFavoriteMedia(source, address, {
        title: 'Synthetic movie',
        tmdbId: '100',
    });
    assert(media);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_info')
            throw new Error('Details unavailable');
        return [
            { stream_id: 42, tmdb_id: 200, container_extension: 'mp4' },
            {
                stream_id: 42,
                direct_source: 'https://media.example/unverified',
            },
        ];
    };
    const provider = createProvider(source, transport, async () => undefined);
    await assert.rejects(
        provider.resolve(media, new AbortController().signal),
        /no longer matches/
    );
});
