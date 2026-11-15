import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteItems,
    mergeFavoriteSource,
    ProviderTransport,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
    sameFavorite,
} from '@iptvnator/tv/data-access';
import { initialData, type Source } from '@iptvnator/tv/util';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'tv-source',
    libraryId: 'server-source',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    endpoint: 'https://portal.example/server/load.php',
    macAddress: '00:00:00:00:00:01',
    full: false,
};
const address: FavoriteAddress = {
    instanceId: 'server',
    scope: 'shared',
    sourceId: 'server-source',
    sourceIncarnation: 'generation',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};

test('Stalker rejects an ID that matches a different catalog row on another page', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels') return { js: [] };
        assert.equal(params.action, 'get_ordered_list');
        return {
            js: {
                total_items: 2,
                max_page_items: 1,
                data: [
                    {
                        id: params.p === 1 ? '1042' : '42',
                        stream_id: params.p === 1 ? '42' : '76',
                        cmd: 'https://media.example/channel',
                    },
                ],
            },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const item = resolveFavoriteMedia(source, address);
    assert(item);
    await assert.rejects(
        provider.resolve(item, new AbortController().signal),
        /ambiguous/
    );
});

for (const mode of ['regular', 'lazy'] as const) {
    test(`shared Stalker ${mode} series requests seasons under its catalog row ID`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const calls: unknown[] = [];
        transport.request = async (_source, _route, params) => {
            assert.equal(params.type, mode === 'lazy' ? 'vod' : 'series');
            if (params.movie_id) {
                calls.push(params.movie_id);
                return { js: { data: [] } };
            }
            return {
                js: {
                    data: [
                        {
                            id: '1042',
                            stream_id: '42',
                            ...(mode === 'lazy' ? { is_series: true } : {}),
                        },
                    ],
                },
            };
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(source, {
            ...address,
            content: { provider: 'stalker', kind: 'series', id: '42', mode },
        });
        assert(item);
        await provider.episodes(item, new AbortController().signal);
        assert.deepEqual(calls, ['1042']);
    });
}

test('shared Stalker radio and TV with the same ID remain separate and radio skips EPG', async () => {
    const radio = {
        ...address,
        content: { provider: 'stalker', kind: 'radio', id: '42' },
    } as const;
    const entries = [radio, address].map((address) => ({
        address,
        state: { revision: 1, member: true },
    }));
    const context = {
        sourceId: address.sourceId,
        sourceIncarnation: address.sourceIncarnation,
        provider: 'stalker',
    } as const;
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        library: {
            url: 'https://library.example',
            token: '',
            instanceId: address.instanceId,
            lastSync: 0,
            originals: {},
        },
    };
    const resolved = await resolveFavoriteEntries(source, entries);
    const items = favoriteItems(
        mergeFavoriteSource(data, source, context, entries, resolved)
    );
    assert.equal(items.length, 2);
    assert.equal(sameFavorite(items[0], items[1]), false);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () =>
        assert.fail('Radio queried the provider guide');
    const provider = createProvider(source, transport, async () => undefined);
    assert.deepEqual(
        await provider.epg(items[0], new AbortController().signal),
        []
    );
});

test('Xtream shared favorites refuse contradictory fresh and cached metadata', async () => {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'server-source',
        provider: 'xtream',
        url: 'https://portal.example',
        name: 'Synthetic portal',
    };
    const movie = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { title: 'Synthetic movie', tmdbId: '123', releaseYear: '2021' }
    );
    assert(movie);
    const details = {
        info: { tmdb_id: 456, releasedate: '2022-01-01' },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    };
    for (const cached of [false, true]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            assert.equal(
                cached,
                false,
                'Cached details should be checked first'
            );
            assert.equal(params.action, 'get_vod_info');
            return details;
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = cached
            ? { ...movie, raw: { ...movie.raw, details } }
            : movie;
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /no longer matches/
        );
    }
});
