import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteItems,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    recordProgress,
    seriesAction,
    type Source,
    type Media,
} from '@iptvnator/tv/util';
import type { FavoriteAddress } from '@iptvnator/shared/interfaces/favorites-sync';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: 'synthetic-shared-source',
    sourceIncarnation: 'generation',
    content: { provider: 'xtream', kind: 'series', id: '42' },
};
const signal = new AbortController().signal;

for (const canceled of [false, true])
    test(`Xtream Live keeps its browse catalog after a ${canceled ? 'canceled' : 'malformed'} favorite lookup`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        let liveRequests = 0;
        let reply!: (value: unknown) => void;
        const pending = new Promise<unknown>((resolve) => {
            reply = resolve;
        });
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_live_categories') return [];
            assert.equal(params.action, 'get_live_streams');
            return ++liveRequests === 1
                ? [{ stream_id: 42, name: 'Synthetic browse channel' }]
                : pending;
        };
        const client = createProvider(source, transport, async () => undefined);
        const item = resolveFavoriteMedia(source, {
            ...address,
            content: { provider: 'xtream', kind: 'live', id: '42' },
        });
        assert(item);
        const browse = () => client.catalog('live', '', 0, '', signal);
        try {
            const original = await browse();
            assert.equal(original.items.length, 1);
            const controller = new AbortController();
            const lookup = client.resolve(item, controller.signal);
            if (canceled) controller.abort();
            reply(
                canceled
                    ? [{ stream_id: 42, name: 'Synthetic late channel' }]
                    : {}
            );
            await assert.rejects(
                lookup,
                canceled ? { name: 'AbortError' } : /unavailable/
            );
            assert.deepEqual((await browse()).items, original.items);
            assert.equal(liveRequests, 2);
        } finally {
            client.dispose();
        }
    });

test('a year-only shared movie retains the identity established by opening details', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let replacement = false;
    transport.request = async (_source, _route, params) =>
        params.action === 'get_vod_streams'
            ? [
                  {
                      stream_id: 42,
                      tmdb: 100,
                      year: '2020',
                      container_extension: 'mp4',
                  },
              ]
            : {
                  info: { tmdb: replacement ? 200 : 100, year: '2020' },
                  movie_data: {
                      stream_id: 42,
                      container_extension: 'mp4',
                      direct_source: replacement
                          ? 'https://media.example/replacement'
                          : 'https://media.example/original',
                  },
              };
    const item = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { title: 'Synthetic movie', releaseYear: '2020' }
    );
    assert(item);
    const provider = createProvider(source, transport, async () => undefined);
    try {
        const selected = await provider.details(item, signal);
        replacement = true;
        await assert.rejects(
            provider.resolve(selected, signal),
            /identity|matches/
        );
    } finally {
        provider.dispose();
    }
});

for (const failure of ['wrong-stream', 'conflicting-hints'])
    test(`ordinary Xtream playback rejects cached ${failure} details`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const item: Media = {
            id: 'synthetic-movie',
            sourceId: source.id,
            providerId: '42',
            kind: 'movie',
            title: 'Synthetic movie',
            raw: {
                details: {
                    info: { tmdb_id: 100 },
                    movie_data: {
                        stream_id: failure === 'wrong-stream' ? 99 : 42,
                        tmdb_id: failure === 'wrong-stream' ? 100 : 200,
                        container_extension: 'mp4',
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
            await assert.rejects(
                provider.resolve(item, signal),
                /identity|stream|matches/
            );
        } finally {
            provider.dispose();
        }
    });

test('a TV-only movie favorite reopens with its confirmed detail year', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let detailTmdb = 17;
    transport.request = async (_source, _route, { action }) => {
        assert.equal(action, 'get_vod_info');
        return {
            info: { tmdb_id: detailTmdb, releaseDate: '2021-01-01' },
            movie_data: { stream_id: 42, container_extension: 'mp4' },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const item: Media = {
        id: 'synthetic-movie',
        sourceId: source.id,
        providerId: '42',
        kind: 'movie',
        title: 'Synthetic movie',
        raw: {
            stream_id: 42,
            tmdb_id: 17,
            release_year: 2020,
            localFavoriteHints: { tmdbId: '17', releaseYear: '2021' },
        },
    };
    try {
        const details = await provider.details(item, signal);
        assert.match(
            (await provider.resolve(details, signal)).url,
            /\/42\.mp4$/
        );
        detailTmdb = 38;
        await assert.rejects(
            provider.resolve(item, signal),
            /identity|matches/
        );
    } finally {
        provider.dispose();
    }
});

for (const selection of [
    'catalog',
    'no-tmdb',
    'saved',
    'wrong-series',
    'wrong-tmdb',
])
    test(`Xtream handles a different detail release year for a ${selection} series`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        let changedTmdb = selection === 'wrong-tmdb';
        transport.request = async (_source, _route, { action }) => {
            if (action === 'get_series_categories') return [];
            if (action === 'get_series')
                return [
                    {
                        series_id: 42,
                        tmdb_id: selection === 'no-tmdb' ? undefined : 17,
                        release_year: 2020,
                    },
                ];
            assert.equal(action, 'get_series_info');
            return {
                info: {
                    series_id: selection === 'wrong-series' ? 99 : 42,
                    tmdb_id: changedTmdb
                        ? 38
                        : selection === 'no-tmdb'
                          ? undefined
                          : 17,
                    releaseDate: '2021-01-01',
                },
                episodes: {
                    1: [{ id: 71, episode_num: 1, container_extension: 'mp4' }],
                },
            };
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            const {
                items: [catalog],
            } = await provider.catalog('series', '', 0, '', signal);
            const item =
                selection === 'saved'
                    ? resolveFavoriteMedia(source, address, {
                          tmdbId: '17',
                          releaseYear: '2020',
                      })
                    : catalog;
            assert(item);
            if (selection === 'catalog' || selection === 'no-tmdb') {
                const detail = await provider.details(item, signal);
                const episodes = await provider.episodes(detail, signal);
                const [episode] = episodes;
                assert.equal(episode?.providerId, '71');
                const data = { ...initialData(), sources: [source] };
                assert.equal(
                    seriesAction(detail, episodes, data)?.kind,
                    'start'
                );
                const resumed = recordProgress(data, {
                    item: episode,
                    seconds: 25,
                    duration: 100,
                    updated: 1,
                });
                assert.equal(
                    seriesAction(detail, episodes, resumed)?.kind,
                    'resume'
                );
                const legacy = {
                    ...data,
                    positions: {
                        [episode.id]: {
                            ...resumed.positions[episode.id],
                            item: {
                                ...episode,
                                parentSeries: { ...catalog, year: detail.year },
                            },
                        },
                    },
                };
                assert.equal(
                    seriesAction(
                        detail,
                        scopeViewingItems(episodes, legacy),
                        legacy
                    )?.progress?.seconds,
                    25
                );
                assert.match(
                    (await provider.resolve(episode, signal)).url,
                    /\/71\.mp4$/
                );
                const [localFavorite] = favoriteItems({
                    ...data,
                    favorites: [detail],
                });
                const [localEpisode] = await provider.episodes(
                    localFavorite,
                    signal
                );
                assert.equal(localEpisode?.providerId, '71');
                if (selection === 'catalog') {
                    changedTmdb = true;
                    await assert.rejects(
                        provider.episodes(localFavorite, signal),
                        /unavailable|matches/
                    );
                }
            } else
                await assert.rejects(
                    provider.episodes(item, signal),
                    /unavailable|matches/
                );
        } finally {
            provider.dispose();
        }
    });

for (const mode of [
    'reused-parent',
    'removed-episode',
    'ambiguous',
    'changed-episode-id',
    'exact-duplicate',
    'unconfirmed-parent',
])
    test(`a resumed shared Xtream episode validates its parent and current coordinates (${mode})`, async () => {
        let restarted = false;
        let duplicatesLater = false;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_series'
                ? [{ series_id: 42 }]
                : {
                      info: {
                          tmdb:
                              restarted && mode === 'unconfirmed-parent'
                                  ? undefined
                                  : restarted && mode === 'reused-parent'
                                    ? 200
                                    : 100,
                          name: 'Synthetic series',
                      },
                      episodes: {
                          '1':
                              restarted && mode === 'removed-episode'
                                  ? []
                                  : Array.from(
                                        {
                                            length:
                                                (restarted &&
                                                    [
                                                        'ambiguous',
                                                        'exact-duplicate',
                                                    ].includes(mode)) ||
                                                duplicatesLater
                                                    ? 2
                                                    : 1,
                                        },
                                        (_, index) => ({
                                            id: restarted
                                                ? (mode === 'exact-duplicate'
                                                      ? 71
                                                      : 72) + index
                                                : 71,
                                            episode_num: 1,
                                            season: 1,
                                            container_extension: restarted
                                                ? 'mkv'
                                                : 'mp4',
                                            title: 'Synthetic episode',
                                        })
                                    ),
                      },
                  };
        const parent = resolveFavoriteMedia(source, address, { tmdbId: '100' });
        assert(parent);
        const first = createProvider(source, transport, async () => undefined);
        const [episode] = await first.episodes(parent, signal);
        assert(episode);
        const saved = structuredClone(episode);
        first.dispose();
        restarted = true;
        const second = createProvider(source, transport, async () => undefined);
        if (mode === 'changed-episode-id' || mode === 'exact-duplicate') {
            const resolved = await second.resolve(saved, signal);
            assert.match(
                resolved.url,
                mode === 'exact-duplicate' ? /\/71\.mkv$/ : /\/72\.mkv$/
            );
            assert.equal(
                resolved.item?.providerId,
                mode === 'exact-duplicate' ? '71' : '72'
            );
            assert.equal(resolved.item?.id, saved.id);
            if (mode === 'changed-episode-id') {
                duplicatesLater = true;
                assert.match(
                    (
                        await second.resolve(
                            structuredClone(resolved.item!),
                            signal
                        )
                    ).url,
                    /\/72\.mkv$/
                );
            }
        } else
            await assert.rejects(
                second.resolve(saved, signal),
                /unavailable|no longer supplied/
            );
        assert.equal(saved.providerId, '71');
        second.dispose();
    });

for (const confirmed of [false, true])
    test(`a catalog-verified Xtream movie keeps its fresh details through an outage (confirmed ${confirmed})`, async () => {
        let offline = false;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (offline) throw new Error('Synthetic provider outage');
            return params.action === 'get_vod_info'
                ? {
                      movie_data: {
                          stream_id: 42,
                          direct_source: 'https://media.example/current',
                      },
                  }
                : [{ stream_id: 42, ...(confirmed ? { tmdb_id: 100 } : {}) }];
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(
            source,
            {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { tmdbId: '100' }
        );
        assert(item);
        const loaded = await provider.details(item, signal);
        if (!confirmed)
            await assert.rejects(
                provider.resolve(loaded, signal),
                /complete|unavailable/
            );
        offline = true;
        if (confirmed)
            assert.equal(
                (await provider.resolve(loaded, signal)).url,
                'https://media.example/current'
            );
        else await assert.rejects(provider.resolve(loaded, signal), /outage/);
        provider.dispose();
    });

for (const title of ['', 'Synthetic series'])
    test(`duplicate episode streams retain distinct coordinates with parent title ${JSON.stringify(title)}`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async () => ({
            episodes: {
                '1': [1, 2].map((number) => ({
                    id: 71,
                    season: 1,
                    episode_num: number,
                    title: `Synthetic episode ${number}`,
                    container_extension: 'mp4',
                })),
            },
        });
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const parent: Media = {
            id: 'synthetic-parent',
            sourceId: source.id,
            providerId: '42',
            kind: 'series',
            title,
            raw: { series_id: 42 },
        };
        try {
            const episodes = await provider.episodes(parent, signal);
            const visible = scopeViewingItems(episodes, {
                ...initialData(),
                sources: [source],
            });
            assert.deepEqual(
                visible.map((item) => item.episode),
                [1, 2]
            );
            assert.equal(new Set(visible.map((item) => item.id)).size, 2);
        } finally {
            provider.dispose();
        }
    });

for (const reversed of [false, true])
    test(`metadata-only catalog identity cannot confirm another row's playback fields (reversed ${reversed})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        const rows = [
            { stream_id: 42, tmdb_id: 100 },
            {
                stream_id: 42,
                direct_source: 'https://media.example/unconfirmed',
            },
        ];
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? {}
                : reversed
                  ? [...rows].reverse()
                  : rows;
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(
            source,
            {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '42' },
            },
            { tmdbId: '100' }
        )!;
        try {
            await assert.rejects(provider.resolve(item, signal), /complete/);
        } finally {
            provider.dispose();
        }
    });
