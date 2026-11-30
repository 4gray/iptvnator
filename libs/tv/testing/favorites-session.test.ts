import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    FavoriteM3uCatalogs,
    mergeLibrary,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    favoriteSourceContext,
    initialData,
    recoverSeriesContext,
    type Source,
} from '@iptvnator/tv/util';

const portal: Source = {
    id: 'synthetic-portal',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    full: false,
};
const address = {
    instanceId: 'synthetic-server',
    scope: 'shared' as const,
    sourceId: 'synthetic-source',
    sourceIncarnation: 'generation',
    content: {
        provider: 'stalker' as const,
        kind: 'series' as const,
        mode: 'embedded' as const,
        id: '1042',
    },
};

test('a resumed shared Stalker episode verifies its parent and refreshes its command', async () => {
    let available = true;
    let command = 'https://media.example/first';
    const sent: string[] = [];
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'create_link') {
            sent.push(String(params.cmd));
            return { js: { cmd: String(params.cmd) } };
        }
        return {
            js: {
                total_items: available ? 1 : 0,
                data: available
                    ? [
                          {
                              id: '1042',
                              series: [1],
                              name: 'Synthetic series',
                              cmd: command,
                          },
                      ]
                    : [],
            },
        };
    };
    const first = createProvider(portal, transport, async () => undefined);
    const parent = resolveFavoriteMedia(portal, address, {
        title: 'Synthetic series',
        episodes: [1],
    });
    assert(parent);
    const signal = new AbortController().signal;
    const [episode] = await first.episodes(parent, signal);
    assert(episode?.parentSeries?.raw.sharedReference);
    const untagged = {
        ...episode.parentSeries,
        raw: { ...episode.parentSeries.raw, sharedReference: undefined },
    };
    const repaired = recoverSeriesContext(
        {
            ...initialData(),
            history: [
                { item: episode, seconds: 15, duration: 100, updated: 1 },
            ],
        },
        [untagged]
    );
    const saved = structuredClone(repaired.history[0].item);
    assert.deepEqual(saved.parentSeries?.raw.sharedReference, address.content);
    first.dispose();
    command = 'https://media.example/current';
    const second = createProvider(portal, transport, async () => undefined);
    assert.equal((await second.resolve(saved, signal)).url, command);
    assert.deepEqual(sent, [command]);
    second.dispose();
    available = false;
    const third = createProvider(portal, transport, async () => undefined);
    await assert.rejects(third.resolve(saved, signal), /unavailable/);
    assert.deepEqual(sent, [command]);
    third.dispose();
});

test('Stalker favorite lookup uses the same all-items wildcard as Live', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js: {
            total_items: params.genre === '*' ? 1 : 0,
            data:
                params.genre === '*'
                    ? [
                          {
                              id: '42',
                              cmd: 'https://media.example/live',
                              use_http_tmp_link: 0,
                              wowza_tmp_link: 0,
                          },
                      ]
                    : [],
        },
    });
    const provider = createProvider(portal, transport, async () => undefined);
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    assert.equal(
        (await provider.resolve(item, new AbortController().signal)).url,
        'https://media.example/live'
    );
});

test('Stalker exact bulk matches tolerate unrelated duplicate channels', async () => {
    let ordered = 0;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action !== 'get_all_channels') {
            ordered++;
            return { js: { total_items: 0, data: [] } };
        }
        const other = { id: '10', cmd: 'https://media.example/other' };
        return {
            js: [
                other,
                other,
                {
                    id: '42',
                    cmd: 'https://media.example/live',
                    use_http_tmp_link: 0,
                    wowza_tmp_link: 0,
                },
            ],
        };
    };
    const provider = createProvider(portal, transport, async () => undefined);
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    assert.equal(
        (await provider.resolve(item, new AbortController().signal)).url,
        'https://media.example/live'
    );
    assert.equal(ordered, 1);
});

for (const trigger of ['catalog', 'link'])
    test(`Stalker ${trigger} session repair retires commands verified with the previous token`, async () => {
        let expired = false;
        let handshake = 0;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'handshake')
                return {
                    js: {
                        token: ++handshake === 1 ? 'persisted' : 'renewed',
                        random: 'synthetic',
                    },
                };
            if (expired && params.token !== 'renewed')
                return 'Authorization failed.';
            if (params.action === 'create_link')
                assert.fail(
                    'An expired favorite command cannot be retried after repair.'
                );
            if (params.action === 'get_profile')
                return { js: { id: 1, status: 0 } };
            if (params.action !== 'get_ordered_list') return { js: [] };
            return {
                js: {
                    total_items: expired ? 0 : 1,
                    data: expired
                        ? []
                        : [
                              {
                                  id: '1042',
                                  series: [1],
                                  cmd: 'https://media.example/previous',
                              },
                          ],
                },
            };
        };
        const source = {
            ...portal,
            endpoint: 'https://portal.example/server/load.php',
            full: true,
            token: 'persisted',
            macAddress: '00:00:00:00:00:01',
        };
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        const signal = new AbortController().signal;
        try {
            await provider.connect(signal);
            const parent = resolveFavoriteMedia(source, address);
            assert(parent);
            const loaded = await provider.details(parent, signal);
            expired = true;
            if (trigger === 'catalog')
                await provider.catalog('live', '', 0, '', signal);
            await assert.rejects(
                provider.resolve(loaded, signal),
                /unavailable/
            );
            assert.equal(handshake, 2);
        } finally {
            provider.dispose();
        }
    });

test('Xtream catalog identity confirms a complete detail stream even without catalog playback fields', async () => {
    const source = { ...portal, provider: 'xtream' as const };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_vod_info'
            ? {
                  movie_data: {
                      stream_id: 42,
                      direct_source: 'https://media.example/current',
                  },
              }
            : [{ stream_id: 42, tmdb_id: 100 }];
    const provider = createProvider(source, transport, async () => undefined);
    const item = resolveFavoriteMedia(
        source,
        {
            ...address,
            content: { provider: 'xtream', kind: 'movie', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(item);
    assert.equal(
        (await provider.resolve(item, new AbortController().signal)).url,
        'https://media.example/current'
    );
});

test('an exact Stalker favorite can open before a large catalog ends', async () => {
    let pages = 0;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        pages++;
        assert(Number(params.p) <= 20);
        return {
            js: {
                total_items: 10000,
                max_page_items: 1,
                data: [
                    {
                        id:
                            params.p === 1
                                ? '42'
                                : String(100 + Number(params.p)),
                        cmd: 'https://media.example/current',
                        use_http_tmp_link: 0,
                        wowza_tmp_link: 0,
                    },
                ],
            },
        };
    };
    const provider = createProvider(portal, transport, async () => undefined);
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: { provider: 'stalker', kind: 'movie', id: '42' },
    });
    assert(item);
    assert.equal(
        (await provider.resolve(item, new AbortController().signal)).url,
        'https://media.example/current'
    );
    assert.equal(pages, 20);
});

for (const catalog of [
    [],
    [{ stream_id: 99, tmdb_id: 100, container_extension: 'mp4' }],
])
    test(`sparse Xtream playback requires its own catalog row (${catalog.length} rows)`, async () => {
        const source = { ...portal, provider: 'xtream' as const };
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) =>
            params.action === 'get_vod_info'
                ? { movie_data: { stream_id: 42, container_extension: 'mp4' } }
                : catalog;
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
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /no complete/
        );
    });

test('an incomplete M3U row cannot replace a successfully indexed playlist', async () => {
    const source: Source = {
        ...portal,
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const transport = new ProviderTransport('https://backend.example');
    let items: Record<string, unknown>[] = [
        { name: 'Synthetic channel', url: 'https://media.example/live' },
    ];
    transport.request = async () => ({ playlist: { items } });
    const catalogs = new FavoriteM3uCatalogs();
    const signal = new AbortController().signal;
    const first = await catalogs.index(source, transport, signal, false);
    for (const url of [undefined, 42, false]) {
        items = [{ name: 'Synthetic truncated channel', url }];
        await assert.rejects(
            catalogs.index(source, transport, signal, true),
            /Incomplete playlist row/
        );
    }
    assert.equal(await catalogs.index(source, transport, signal, false), first);
});

for (const id of ['constructor', '__proto__', 'toString'])
    test(`library IDs named ${id} read only persisted favorite contexts`, () => {
        const source = { ...portal, libraryId: id };
        const library = {
            url: 'https://library.example',
            token: '',
            instanceId: 'synthetic-server',
            originals: {},
            lastSync: 0,
        };
        const data = { ...initialData(), sources: [source], library };
        const next = mergeLibrary(data, library, [source]);
        assert.equal(favoriteSourceContext(next, id), undefined);
        assert.doesNotThrow(() => structuredClone(next));
    });
