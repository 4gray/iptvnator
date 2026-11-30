import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    recordProgress,
    withSeriesContext,
    findEpisode,
    type Media,
    type Source,
} from '@iptvnator/tv/util';
const source: Source = {
    id: 'synthetic-source',
    provider: 'xtream',
    name: 'Synthetic portal',
    url: 'https://portal.example',
    username: 'user1',
    password: 'pass1',
};
const signal = () => new AbortController().signal;

for (const kind of ['movie', 'series'] as const)
    test(`Xtream ${kind} reconciles fresh detail identity with the catalog without requiring absent optional hints`, async () => {
        for (const catalogTmdb of [200, undefined]) {
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async (_source, _route, params) => {
                if (params.action === 'get_vod_info')
                    return {
                        info: { tmdb_id: 100, year: '2020' },
                        movie_data: {
                            stream_id: 42,
                            container_extension: 'mp4',
                        },
                    };
                if (params.action === 'get_series_info')
                    return {
                        info: { tmdb_id: 100, year: '2020' },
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
                return [
                    {
                        stream_id: 42,
                        series_id: 42,
                        tmdb_id: catalogTmdb,
                        year: '2020',
                        container_extension: 'mp4',
                    },
                ];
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
            const response =
                kind === 'movie'
                    ? provider.resolve(item, signal())
                    : provider.episodes(item, signal());
            if (catalogTmdb)
                await assert.rejects(response, /matches|identity|unavailable/i);
            else {
                const result = await response;
                if (Array.isArray(result)) assert.equal(result.length, 1);
                else assert.match(result.url, /\/42\.mp4$/);
            }
        }
    });

test('episode checkpoint ownership prefers the current stream and never borrows historical ambiguous coordinates', () => {
    const parent: Media = {
        id: 'synthetic-series',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { sharedFavoriteHints: { tmdbId: '100' } },
    };
    const episode = (id: string): Media =>
        withSeriesContext(
            {
                id: `synthetic-episode-${id}`,
                sourceId: source.id,
                providerId: id,
                kind: 'episode',
                parentId: parent.id,
                season: 1,
                episode: 1,
                title: 'Synthetic episode',
                raw: {},
            },
            parent
        );
    const original = episode('71');
    let data = recordProgress(
        { ...initialData(), sources: [source] },
        { item: original, seconds: 20, duration: 100, updated: 1 }
    );
    const [moved] = scopeViewingItems([episode('72')], data);
    assert.equal(moved.id, original.id);
    data = recordProgress(data, {
        item: moved,
        seconds: 40,
        duration: 100,
        updated: 2,
    });
    const [reused, current] = scopeViewingItems(
        [original, episode('72')],
        data
    );
    assert.notEqual(reused.id, moved.id);
    assert.equal(current.id, moved.id);
    data = recordProgress(data, {
        item: reused,
        seconds: 10,
        duration: 100,
        updated: 3,
    });
    const [remaining] = scopeViewingItems([original], data);
    assert.equal(remaining.id, reused.id);
    data = recordProgress(data, {
        item: remaining,
        seconds: 15,
        duration: 100,
        updated: 4,
    });
    assert.equal(data.positions[moved.id].seconds, 40);
    assert.equal(data.positions[reused.id].seconds, 15);
    assert.equal(
        findEpisode({ ...moved, ambiguousEpisodeCoordinates: true }, [
            original,
        ]),
        undefined
    );
    assert.equal(
        findEpisode(moved, [
            { ...original, ambiguousEpisodeCoordinates: true },
        ]),
        undefined
    );
});

test('a repeated Stalker page cannot skip a later bulk-command collision', async () => {
    for (const collision of [true, false]) {
        const stalker: Source = { ...source, provider: 'stalker', full: false };
        const transport = new ProviderTransport('https://backend.example');
        const pages: number[] = [];
        const first = {
            id: '42',
            stream_id: '42',
            cmd: 'https://media.example/first',
            use_http_tmp_link: 0,
            wowza_tmp_link: 0,
        };
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [first] };
            const page = Number(params.p);
            pages.push(page);
            return {
                js: {
                    total_items: 2,
                    max_page_items: 1,
                    data: [
                        page < 3
                            ? first
                            : {
                                  ...first,
                                  id: '100',
                                  stream_id: collision ? '42' : '100',
                                  cmd: 'https://media.example/later',
                              },
                    ],
                },
            };
        };
        const item = resolveFavoriteMedia(stalker, {
            instanceId: 'synthetic-server',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        });
        assert(item);
        const provider = createProvider(
            stalker,
            transport,
            async () => undefined
        );
        try {
            const response = provider.resolve(item, signal());
            if (collision) await assert.rejects(response, /ambiguous/i);
            else assert.equal((await response).url, first.cmd);
            assert.deepEqual(pages, [1, 2, 3]);
        } finally {
            provider.dispose();
        }
    }
});

test('complete saved identity still selects its matching catalog row when details omit playback fields', async () => {
    for (const ids of [
        [100, 200],
        [200, 100],
    ]) {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? {
                      info: { tmdb_id: 100, year: '2020' },
                      movie_data: { stream_id: 42 },
                  }
                : ids.map((tmdb_id) => ({
                      stream_id: 42,
                      tmdb_id,
                      year: '2020',
                      direct_source: `https://media.example/${tmdb_id}.mp4`,
                  }));
        const item = resolveFavoriteMedia(
            source,
            {
                instanceId: 'synthetic-server',
                scope: 'shared',
                sourceId: 'synthetic-library',
                sourceIncarnation: 'first',
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { tmdbId: '100', releaseYear: '2020' }
        );
        assert(item);
        assert.equal(
            (
                await createProvider(
                    source,
                    transport,
                    async () => undefined
                ).resolve(item, signal())
            ).url,
            'https://media.example/100.mp4'
        );
    }
});

for (const evidence of ['split', 'conflict', 'different rows'] as const) {
    test(`Xtream refreshes an archived movie only with compatible catalog and detail evidence (${evidence})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const catalog = [
            { stream_id: 42, tmdb_id: evidence === 'conflict' ? 200 : 100 },
            ...(evidence === 'different rows'
                ? [{ stream_id: 42, release_year: 2021 }]
                : []),
        ];
        transport.request = async (_source, _route, { action }) =>
            action === 'get_vod_info'
                ? {
                      info:
                          evidence === 'different rows'
                              ? {}
                              : { releaseDate: '2021-01-01' },
                      movie_data: {
                          stream_id: 42,
                          direct_source: 'https://media.example/current.mp4',
                      },
                  }
                : catalog;
        const item: Media = {
            id: 'synthetic-movie',
            sourceId: source.id,
            providerId: '42',
            kind: 'movie',
            title: 'Synthetic archived movie',
            raw: {
                localFavoriteHints: { tmdbId: '100', releaseYear: '2021' },
                localFavoriteDetails: {
                    info: { tmdb_id: 100, releaseDate: '2021-01-01' },
                    movie_data: {
                        stream_id: 42,
                        direct_source: 'https://media.example/archived.mp4',
                    },
                },
            },
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            const playback = provider.resolve(item, signal());
            if (evidence === 'conflict')
                await assert.rejects(playback, /no longer matches/);
            else
                assert.equal(
                    (await playback).url,
                    `https://media.example/${evidence === 'split' ? 'current' : 'archived'}.mp4`
                );
        } finally {
            provider.dispose();
        }
    });
}

test('identical provider episode rows remain unambiguous and retain compatible stream-change progress', () => {
    const parent: Media = {
        id: 'synthetic-series',
        sourceId: source.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { sharedFavoriteHints: { tmdbId: '100' } },
    };
    const original = withSeriesContext(
        {
            id: 'synthetic-episode-71',
            sourceId: source.id,
            providerId: '71',
            kind: 'episode',
            parentId: parent.id,
            season: 1,
            episode: 1,
            title: 'Synthetic episode',
            raw: {},
        },
        parent
    );
    const initial = { ...initialData(), sources: [source] };
    const [selected] = scopeViewingItems([original, { ...original }], initial);
    assert.equal(selected.ambiguousEpisodeCoordinates, undefined);
    const saved = recordProgress(initial, {
        item: selected,
        seconds: 35,
        duration: 100,
        updated: 1,
    });
    const [moved] = scopeViewingItems(
        [{ ...original, id: 'synthetic-episode-72', providerId: '72' }],
        saved
    );
    assert.equal(moved.id, selected.id);
    assert.equal(saved.positions[moved.id].seconds, 35);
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
