import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    FavoriteM3uCatalogs,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    initialData,
    nextEpisode,
    recordProgress,
    seriesForEpisode,
    withSeriesContext,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'xtream',
    url: 'https://portal.example',
    macAddress: '00:00:00:00:00:01',
    token: 'synthetic-old',
    full: false,
};
const address = {
    instanceId: 'synthetic-server',
    scope: 'shared' as const,
    sourceId: 'synthetic-shared-source',
    sourceIncarnation: 'generation',
};
const signal = new AbortController().signal;
const parent: Media = {
    id: 'synthetic-parent',
    sourceId: source.id,
    providerId: '42',
    kind: 'series',
    title: 'Synthetic series',
    raw: { sharedFavoriteHints: { tmdbId: '100' } },
};
const episode = (id: string): Media =>
    withSeriesContext(
        {
            id,
            providerId: id,
            sourceId: source.id,
            kind: 'episode',
            title: 'Synthetic episode',
            parentId: parent.id,
            season: 1,
            episode: 1,
            raw: {},
        },
        parent
    );

test('opening a sparse parent keeps saved identity before requesting series details', async () => {
    const saved = episode('71');
    const sparse = {
        ...parent,
        title: 'Synthetic catalog series',
        raw: { series_id: 42 },
    };
    const selected = seriesForEpisode(saved, [sparse]);
    assert(selected);
    assert.deepEqual(
        selected.raw.sharedFavoriteHints,
        parent.raw.sharedFavoriteHints
    );
    assert.equal(selected.title, sparse.title);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({
        info: { tmdb: 200 },
        episodes: {
            '1': [
                {
                    id: 71,
                    season: 1,
                    episode_num: 1,
                    container_extension: 'mp4',
                },
            ],
        },
    });
    const provider = createProvider(source, transport, async () => undefined);
    await assert.rejects(provider.episodes(selected, signal), /unavailable/);
    provider.dispose();
});

test('an exact episode keeps its own key when a removed duplicate was watched more recently', () => {
    const first = episode('71');
    const second = episode('72');
    const initial = { ...initialData(), sources: [source] };
    const data = recordProgress(
        recordProgress(initial, {
            item: second,
            seconds: 20,
            duration: 100,
            updated: 1,
        }),
        { item: first, seconds: 60, duration: 100, updated: 2 }
    );
    const [surviving] = scopeViewingItems([second], data);
    assert.equal(surviving.id, second.id);
    assert.equal(data.positions[surviving.id].seconds, 20);
    const [newId] = scopeViewingItems([episode('73')], data);
    assert.equal(newId.id, '73');
    assert.equal(data.positions[newId.id], undefined);
    const next = withSeriesContext({ ...episode('74'), episode: 2 }, parent);
    assert.equal(nextEpisode(first, [surviving, next]), next);
});

test('a partial bulk match waits for the bounded Stalker scan before opening', async () => {
    const portal: Source = { ...source, provider: 'stalker' };
    const pages: number[] = [];
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels')
            return {
                js: [
                    {
                        id: '42',
                        cmd: 'https://media.example/wrong',
                        use_http_tmp_link: 0,
                    },
                ],
            };
        pages.push(Number(params.p));
        return {
            js: {
                total_items: 10000,
                max_page_items: 1,
                data: [
                    params.p === 1
                        ? { id: '7' }
                        : {
                              id: '1042',
                              stream_id: '42',
                              cmd: 'https://media.example/original',
                          },
                ],
            },
        };
    };
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    const provider = createProvider(portal, transport, async () => undefined);
    await assert.rejects(provider.resolve(item, signal), /ambiguous/);
    assert.deepEqual(pages, [1, 2]);
    provider.dispose();
});

test('canonical Stalker series metadata joins legacy favorites to catalog episode progress', async () => {
    const portal: Source = { ...source, provider: 'stalker' };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({
        js: {
            total_items: 1,
            data: [
                {
                    id: '1042',
                    stream_id: '42',
                    series: [1, 2],
                    name: 'Synthetic canonical series',
                    cmd: 'https://media.example/series',
                },
            ],
        },
    });
    const provider = createProvider(portal, transport, async () => undefined);
    const legacy = resolveFavoriteMedia(portal, {
        ...address,
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'embedded',
            id: '42',
        },
    });
    assert(legacy);
    const [saved] = await provider.episodes(legacy, signal);
    const catalog = (await provider.catalog('movie', '', 0, '', signal))
        .items[0];
    const fresh = await provider.episodes(catalog, signal);
    const data = recordProgress(
        { ...initialData(), sources: [portal] },
        { item: saved, seconds: 15, duration: 100, updated: 1 }
    );
    const [current] = scopeViewingItems(fresh, data);
    assert.equal(current.id, saved.id);
    assert.equal(data.positions[current.id].seconds, 15);
    assert.equal(
        (saved.parentSeries?.raw.sharedReference as { id: string }).id,
        '42'
    );
    const historical = {
        ...saved,
        id: 'synthetic-legacy-tracking',
        parentId: legacy.id,
        parentSeries: {
            ...saved.parentSeries!,
            id: legacy.id,
            providerId: '42',
        },
    };
    const legacyData = recordProgress(
        { ...initialData(), sources: [portal] },
        { item: historical, seconds: 25, duration: 100, updated: 2 }
    );
    const scoped = scopeViewingItems(fresh, legacyData);
    assert.equal(scoped[0].id, historical.id);
    assert.equal(nextEpisode(historical, scoped), scoped[1]);
    provider.dispose();
});

for (const kind of ['live', 'movie'] as const)
    test(`a repaired Stalker ${kind} lookup restarts before a mixed-session ambiguity escapes`, async () => {
        const portal: Source = { ...source, provider: 'stalker' };
        let handshakes = 0;
        let restarted = false;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'handshake') {
                handshakes++;
                return { js: { token: 'synthetic-new', random: 'synthetic' } };
            }
            if (params.action === 'get_profile')
                return { js: { id: 1, status: 0 } };
            if (params.action === 'get_all_channels') return { js: [] };
            const old = params.token === 'synthetic-old';
            if (old && params.p === 2) return 'Authorization failed.';
            if (!old && params.p === 1) restarted = true;
            return {
                js: {
                    total_items: 2,
                    max_page_items: 1,
                    data: [
                        old
                            ? {
                                  id: '1042',
                                  stream_id: '42',
                                  cmd: 'https://media.example/old',
                                  use_http_tmp_link: 0,
                              }
                            : params.p === 1 || !restarted
                              ? {
                                    id: '42',
                                    cmd: 'https://media.example/current',
                                    use_http_tmp_link: 0,
                                }
                              : { id: '7' },
                    ],
                },
            };
        };
        const item = resolveFavoriteMedia(portal, {
            ...address,
            content: { provider: 'stalker', kind, id: '42' },
        });
        assert(item);
        const provider = createProvider(
            portal,
            transport,
            async () => undefined
        );
        try {
            assert.equal(
                (await provider.resolve(item, signal)).url,
                'https://media.example/current'
            );
            assert.equal(handshakes, 1);
        } finally {
            provider.dispose();
        }
    });

test('an explicit M3U save invalidates a negative URL index before its TTL expires', async () => {
    const playlist: Source = {
        ...source,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const transport = new ProviderTransport('https://backend.example');
    let available = false;
    let requests = 0;
    transport.request = async () => {
        requests++;
        return {
            playlist: {
                items: available
                    ? [
                          {
                              name: 'Synthetic returning channel',
                              url: 'https://media.example/returning',
                          },
                      ]
                    : [],
            },
        };
    };
    const cache = new FavoriteM3uCatalogs();
    const missing = await cache.index(playlist, transport, signal, false);
    available = true;
    assert.equal(
        await cache.index(playlist, transport, signal, false),
        missing
    );
    cache.invalidate(playlist);
    assert.equal(
        (await cache.index(playlist, transport, signal, false)).size,
        1
    );
    assert.equal(requests, 2);
});
