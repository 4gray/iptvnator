import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteItems,
    mediaFavoriteReference,
    mediaFavoriteSnapshot,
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

for (const total of [2, undefined])
    test(`Stalker rejects an ID that matches a different row on another page (total ${total})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            return {
                js: {
                    total_items: total,
                    max_page_items: total === undefined ? 2 : 1,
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
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(source, address);
        assert(item);
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /ambiguous/
        );
    });

for (const lastPage of ['missing', 'repeated'] as const)
    test(`Stalker rejects a stream alias when the last advertised row is ${lastPage}`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => ({
            js:
                params.action === 'get_all_channels'
                    ? []
                    : {
                          total_items: 2,
                          max_page_items: 1,
                          data:
                              params.p === 1 || lastPage === 'repeated'
                                  ? [
                                        {
                                            id: '1042',
                                            stream_id: '42',
                                            cmd: 'https://media.example/channel',
                                        },
                                    ]
                                  : [],
                      },
        });
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const media = resolveFavoriteMedia(source, address);
        assert(media);
        await assert.rejects(
            provider.resolve(media, new AbortController().signal),
            /unavailable/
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
                    data:
                        Number(params.p) === 1
                            ? [
                                  {
                                      ...(mode === 'lazy'
                                          ? {
                                                id: '1042',
                                                stream_id: '42',
                                                is_series: true,
                                            }
                                          : { series_id: '1042' }),
                                  },
                              ]
                            : [],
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
            content: {
                provider: 'stalker',
                kind: 'series',
                id: mode === 'lazy' ? '42' : '1042',
                mode,
            },
        });
        assert(item);
        await provider.episodes(item, new AbortController().signal);
        assert.deepEqual(calls, ['1042']);
    });
}

test('a partial Stalker bulk catalog cannot supply a match missing from the ordered catalog', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let listed = true;
    transport.request = async (_source, _route, params) => ({
        js:
            params.action === 'get_all_channels'
                ? {
                      total_items: 2,
                      data: [
                          {
                              id: '1042',
                              stream_id: '42',
                              cmd: 'https://media.example/current',
                          },
                      ],
                  }
                : {
                      total_items: 1,
                      data: [
                          listed
                              ? {
                                    id: '1042',
                                    stream_id: '42',
                                    cmd: 'https://media.example/current',
                                    use_http_tmp_link: 0,
                                    wowza_tmp_link: 0,
                                }
                              : {
                                    id: '92',
                                    cmd: 'https://media.example/other',
                                },
                      ],
                  },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const media = resolveFavoriteMedia(source, address);
    assert(media);
    assert.equal(media.title, 'live 42');
    assert.equal(
        (await provider.resolve(media, new AbortController().signal)).url,
        'https://media.example/current'
    );
    listed = false;
    await assert.rejects(
        provider.resolve(media, new AbortController().signal),
        /unavailable/
    );
});

test('Stalker episodes keep their catalog playback identity when opened from shared favorites', async () => {
    const row = {
        id: '1042',
        stream_id: '42',
        name: 'Synthetic series',
        series: [1, 2],
        cmd: 'https://media.example/series',
    };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js:
            params.action === 'get_categories'
                ? []
                : { data: [row], total_items: 1 },
    });
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    const catalog = await provider.catalog('movie', '', 0, '', signal);
    const parent = catalog.items[0];
    const content = await mediaFavoriteReference(parent, source);
    assert(content);
    const episodes = await provider.episodes(parent, signal);
    assert.equal(episodes.length, 2);
    for (const reference of [content, { ...content, id: '42' }]) {
        const shared = resolveFavoriteMedia(source, {
            ...address,
            content: reference,
        });
        assert(shared);
        const detailed = await provider.details(shared, signal);
        assert.deepEqual(
            await mediaFavoriteReference(detailed, source),
            reference
        );
        assert.deepEqual(
            (await provider.episodes(detailed, signal)).map(
                ({ id, parentId }) => [id, parentId]
            ),
            episodes.map(({ id, parentId }) => [id, parentId])
        );
    }
});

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
    assert.equal(sameFavorite(items[0], items[1], 'stalker'), false);
    const legacyRadio = {
        ...items[0],
        raw: { id: '42', origin: 'itv', category_id: 'radio' },
    };
    assert.deepEqual(
        await mediaFavoriteReference(legacyRadio, source),
        radio.content
    );
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () =>
        assert.fail('Radio queried the provider guide');
    const provider = createProvider(source, transport, async () => undefined);
    assert.deepEqual(
        await provider.epg(items[0], new AbortController().signal),
        []
    );
});

for (const details of ['unavailable', 'wrong stream'] as const)
    test(`a shared Xtream favorite plays its exact catalog stream when details are ${details}`, async () => {
        const source: Source = {
            id: 'tv-source',
            libraryId: 'server-source',
            provider: 'xtream',
            name: 'Synthetic portal',
            url: 'https://portal.example',
        };
        const media = resolveFavoriteMedia(
            source,
            {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { tmdbId: '100' }
        );
        assert(media);
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_vod_info') {
                if (details === 'unavailable')
                    throw new Error('Details unavailable');
                return {
                    info: {
                        name: 'Synthetic wrong movie',
                        cover: 'https://media.example/wrong.jpg',
                    },
                    movie_data: { stream_id: 88, container_extension: 'mp4' },
                };
            }
            assert.equal(params.action, 'get_vod_streams');
            return [
                {
                    stream_id: 42,
                    tmdb_id: 200,
                    direct_source: 'https://media.example/wrong',
                },
                { stream_id: 42, tmdb_id: 100, container_extension: 'mp4' },
            ];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        if (details === 'wrong stream')
            assert.equal(
                await provider.details(media, new AbortController().signal),
                media
            );
        assert.match(
            (await provider.resolve(media, new AbortController().signal)).url,
            /\/42\.mp4$/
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
    const movieAddress: FavoriteAddress = {
        ...address,
        content: { provider: 'xtream', kind: 'movie', id: '42' },
    };
    const local = resolveFavoriteMedia(source, movieAddress);
    assert(local);
    const catalog = {
        tmdb_id: 0,
        tmdb: 123,
        year: '',
        releaseDate: '2020-03-01',
    };
    assert.deepEqual(
        mediaFavoriteSnapshot(
            { ...local, title: 'Synthetic movie', raw: catalog },
            movieAddress.content
        ),
        {
            title: 'Synthetic movie',
            tmdbId: '123',
        }
    );
    const snapshot = mediaFavoriteSnapshot(
        {
            ...local,
            title: 'Synthetic movie',
            raw: { ...catalog, release_year: 2021 },
        },
        movieAddress.content
    );
    assert.deepEqual(snapshot, {
        title: 'Synthetic movie',
        tmdbId: '123',
        releaseYear: '2021',
    });
    const movie = resolveFavoriteMedia(source, movieAddress, snapshot);
    assert(movie);
    const details = {
        info: { tmdb_id: 456, releasedate: '2022-01-01' },
        movie_data: { stream_id: 42, container_extension: 'mp4' },
    };
    const replacement = { ...local, raw: details.info };
    assert.equal(sameFavorite(movie, replacement, 'xtream'), false);
    const previousDetails = {
        ...details,
        info: { tmdb_id: 123, releasedate: '2021-03-01' },
    };
    for (const cached of [false, true]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            assert.equal(params.action, 'get_vod_info');
            return details;
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = cached
            ? { ...movie, raw: { ...movie.raw, details: previousDetails } }
            : movie;
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /no longer matches/
        );
    }
});
