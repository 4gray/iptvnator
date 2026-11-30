import assert from 'node:assert/strict';
import { test } from 'node:test';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    FavoriteM3uCatalogs,
    ProviderTransport,
    resolveFavoriteEntries,
    createProvider,
    resolveFavoriteMedia,
    requiresMovieViewingIdentity,
    hasAmbiguousXtreamIdentity,
} from '@iptvnator/tv/data-access';
import { initialData, type Media, type Source } from '@iptvnator/tv/util';
const source: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
};

test('M3U URL indexes cannot cross verified source or server incarnations', async () => {
    const playlist: Source = {
        ...source,
        provider: 'm3u',
        url: 'https://playlist.example/synthetic.m3u',
    };
    const url = 'https://media.example/synthetic-channel';
    const transport = new ProviderTransport('https://backend.example');
    let reads = 0;
    transport.request = async () => ({
        playlist: {
            items: ++reads === 1 ? [] : [{ name: 'Synthetic channel', url }],
        },
    });
    const catalogs = new FavoriteM3uCatalogs();
    const content = await m3uFavoriteReference(url);
    for (const [instanceId, sourceIncarnation] of [
        ['first', 'first'],
        ['first', 'replacement'],
        ['replacement', 'replacement'],
    ]) {
        const entry = {
            address: {
                instanceId,
                scope: 'shared' as const,
                sourceId: 'synthetic-library',
                sourceIncarnation,
                content,
            },
            state: { revision: 1, member: true },
        };
        const media = await resolveFavoriteEntries(
            playlist,
            [entry],
            transport,
            new AbortController().signal,
            catalogs
        );
        assert.equal(
            media.size,
            instanceId === 'first' && sourceIncarnation === 'first' ? 0 : 1
        );
        await resolveFavoriteEntries(
            playlist,
            [entry],
            transport,
            new AbortController().signal,
            catalogs
        );
    }
    assert.equal(reads, 3);
});

test('an ambiguous Xtream archive requires fresh selection proof even when the catalog key is unowned', () => {
    const item: Media = {
        id: 'synthetic-catalog',
        sourceId: source.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic sparse movie',
        raw: {},
    };
    const data = {
        ...initialData(),
        sources: [source],
        favorites: [100, 200].map((tmdb_id) => ({
            ...item,
            id: `synthetic-archive-${tmdb_id}`,
            raw: { tmdb_id },
        })),
    };
    assert.equal(hasAmbiguousXtreamIdentity(item, data), true);
    assert.equal(requiresMovieViewingIdentity(item, data), false);
    assert.equal(
        hasAmbiguousXtreamIdentity({ ...item, raw: { tmdb_id: 100 } }, data),
        false
    );
});

test('shared Xtream live lookup rejects contradictory same-ID rows without a saved hint', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () =>
        [100, 200].map((tmdb_id) => ({ stream_id: 42, tmdb_id }));
    const item = resolveFavoriteMedia(source, {
        instanceId: 'synthetic-server',
        scope: 'shared',
        sourceId: 'synthetic-library',
        sourceIncarnation: 'first',
        content: { provider: 'xtream', kind: 'live', id: '42' },
    });
    assert(item);
    await assert.rejects(
        createProvider(source, transport, async () => undefined).resolve(
            item,
            new AbortController().signal
        ),
        /no longer matches|ambiguous/i
    );
});

for (const kind of ['movie', 'series'] as const)
    test(`shared Xtream ${kind} details without a distinguishing ID also check catalog ambiguity`, async () => {
        for (const ambiguous of [true, false]) {
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async (_source, _route, params) => {
                if (params.action === 'get_vod_info')
                    return {
                        info: { year: '2020' },
                        movie_data: {
                            stream_id: 42,
                            container_extension: 'mp4',
                        },
                    };
                if (params.action === 'get_series_info')
                    return {
                        info: { year: '2020' },
                        episodes: {
                            1: [
                                {
                                    id: 71,
                                    episode_num: 1,
                                    season: 1,
                                    container_extension: 'mp4',
                                },
                            ],
                        },
                    };
                return (ambiguous ? [100, 200] : [100]).map((tmdb_id) => ({
                    stream_id: 42,
                    series_id: 42,
                    year: '2020',
                    tmdb_id,
                    container_extension: 'mp4',
                }));
            };
            const item = resolveFavoriteMedia(
                source,
                {
                    instanceId: 'synthetic-server',
                    scope: 'shared',
                    sourceId: 'synthetic-library',
                    sourceIncarnation: 'first',
                    content: { provider: 'xtream', kind, id: '42' },
                },
                { releaseYear: '2020' }
            );
            assert(item);
            const provider = createProvider(
                source,
                transport,
                async () => undefined
            );
            const result =
                kind === 'movie'
                    ? provider.resolve(item, new AbortController().signal)
                    : provider.episodes(item, new AbortController().signal);
            if (ambiguous)
                await assert.rejects(
                    result,
                    /no longer matches|unavailable|identity/i
                );
            else {
                const actual = await result;
                if (Array.isArray(actual)) assert.equal(actual.length, 1);
                else assert.match(actual.url, /\/42\.mp4$/);
            }
        }
    });

test('M3U polling reuses a full cache even when the scan includes an uncached playlist', async () => {
    const transport = new ProviderTransport('https://backend.example');
    const reads: string[] = [];
    transport.request = async (playlist) => {
        reads.push(playlist.id);
        return {
            playlist: { items: [{ url: 'https://media.example/channel' }] },
        };
    };
    const cache = new FavoriteM3uCatalogs();
    const playlists = Array.from({ length: 9 }, (_, n): Source => ({
        ...source,
        id: `synthetic-m3u-${n}`,
        provider: 'm3u',
        url: `https://playlist.example/${n}`,
    }));
    const signal = new AbortController().signal;
    for (const playlist of playlists)
        await cache.index(playlist, transport, signal, false);
    assert.equal(reads.length, 9);
    reads.length = 0;
    for (const playlist of playlists)
        await cache.index(playlist, transport, signal, false);
    assert.deepEqual(reads, [playlists[8].id]);
});

test('Xtream movie cache cannot recover after a conflict followed by an outage', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let tmdb = 100;
    let online = true;
    transport.request = async (_source, _route, params) => {
        if (!online) throw new Error('Synthetic outage');
        assert.equal(params.action, 'get_vod_info');
        return {
            info: { tmdb_id: tmdb },
            movie_data: { stream_id: 42, container_extension: 'mp4' },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const favorite = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100' }
    )!;
    const signal = new AbortController().signal;
    const cached = await provider.details(favorite, signal);
    online = false;
    assert.match((await provider.resolve(cached, signal)).url, /42\.mp4$/);
    online = true;
    tmdb = 200;
    await assert.rejects(provider.resolve(cached, signal), /no longer matches/);
    online = false;
    await assert.rejects(provider.resolve(cached, signal), /Synthetic outage/);
    online = true;
    tmdb = 100;
    assert.match((await provider.resolve(cached, signal)).url, /42\.mp4$/);
});

test('a late canceled Xtream reply cannot revoke a verified offline movie', async () => {
    const transport = new ProviderTransport('https://backend.example');
    const verified = {
        info: { tmdb_id: 100 },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    };
    let response: Promise<unknown> | undefined;
    let online = true;
    transport.request = async (_source, _route, params) => {
        if (!online) throw new Error('Synthetic outage');
        assert.equal(params.action, 'get_vod_info');
        return response ?? verified;
    };
    const favorite = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(favorite);
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    try {
        const selected = await provider.details(favorite, signal);
        online = false;
        assert.match(
            (await provider.resolve(selected, signal)).url,
            /42\.mp4$/
        );
        online = true;
        let reply!: (value: unknown) => void;
        response = new Promise<unknown>((resolve) => {
            reply = resolve;
        });
        const controller = new AbortController();
        const pending = provider.resolve(selected, controller.signal);
        controller.abort();
        reply({ ...verified, info: { tmdb_id: 200 } });
        const result = await pending.catch((error: unknown) => error);
        online = false;
        assert.match(
            (await provider.resolve(selected, signal)).url,
            /42\.mp4$/
        );
        assert(result instanceof Error);
        assert.equal(result.name, 'AbortError');
    } finally {
        provider.dispose();
    }
});

test('an inconclusive Xtream refresh retains verified movie details until an identity conflict', async () => {
    const transport = new ProviderTransport('https://backend.example');
    const url = 'https://media.example/movie';
    let response = 'verified';
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_info' && response !== 'offline') {
            if (response === 'verified')
                return { movie_data: { stream_id: 42, direct_source: url } };
            return {
                info: response === 'conflict' ? { tmdb_id: 200 } : {},
                movie_data: { stream_id: 42 },
            };
        }
        if (params.action === 'get_vod_streams') {
            if (response === 'verified')
                return [{ stream_id: 42, tmdb_id: 100 }];
            if (response === 'sparse-catalog') return [{ stream_id: 42 }];
        }
        throw new Error('Synthetic outage');
    };
    const favorite = resolveFavoriteMedia(
        source,
        {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(favorite);
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    try {
        const cached = await provider.details(favorite, signal);
        for (const incomplete of ['unavailable-catalog', 'sparse-catalog']) {
            response = incomplete;
            assert.equal(await provider.details(cached, signal), cached);
            response = 'offline';
            assert.equal((await provider.resolve(cached, signal)).url, url);
        }
        response = 'conflict';
        await provider.details(cached, signal);
        response = 'offline';
        await assert.rejects(
            provider.resolve(cached, signal),
            /Synthetic outage/
        );
    } finally {
        provider.dispose();
    }
});
