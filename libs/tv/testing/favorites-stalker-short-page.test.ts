import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderTransport,
    resolveFavoriteMedia,
    scopeViewingItems,
} from '@iptvnator/tv/data-access';
import {
    findEpisode,
    initialData,
    nextEpisode,
    recordProgress,
    type Source,
} from '@iptvnator/tv/util';

test('Stalker scans past a renamed repeat before playing a legacy alias', async () => {
    const source: Source = {
        id: 'synthetic-source',
        libraryId: 'synthetic-library',
        name: 'Synthetic provider',
        provider: 'stalker',
        url: 'https://portal.example/server/load.php',
        endpoint: 'https://portal.example/server/load.php',
        macAddress: '00:00:00:00:00:01',
        full: false,
    };
    const pages = new Set<number>();
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels') return { js: [] };
        const page = Number(params.p);
        pages.add(page);
        return {
            js: {
                total_items: 2,
                max_page_items: 1,
                data:
                    page > 3
                        ? []
                        : [
                              {
                                  id: page === 3 ? '42' : '1042',
                                  stream_id: page === 3 ? '76' : '42',
                                  name: `Synthetic channel ${page}`,
                                  cmd:
                                      page === 3
                                          ? 'https://media.example/other'
                                          : 'https://media.example/first',
                                  use_http_tmp_link: 0,
                                  wowza_tmp_link: 0,
                              },
                          ],
            },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const item = resolveFavoriteMedia(source, {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: source.libraryId!,
        sourceIncarnation: 'first',
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    try {
        await assert.rejects(
            provider.resolve(item, new AbortController().signal),
            /ambiguous/
        );
        assert(pages.has(3));
    } finally {
        provider.dispose();
    }
});

test('Stalker detects a later command conflict after an ITV row repeats with an omitted type', async () => {
    const source: Source = {
        id: 'synthetic-source',
        libraryId: 'synthetic-library',
        name: 'Synthetic provider',
        provider: 'stalker',
        url: 'https://portal.example/server/load.php',
        endpoint: 'https://portal.example/server/load.php',
        macAddress: '00:00:00:00:00:01',
        full: false,
    };
    const pages: number[] = [];
    const transport = new ProviderTransport('https://backend.example');
    const target = { id: '42', cmd: 'https://media.example/first' };
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels') return { js: [] };
        if (params.action === 'create_link') return { js: { cmd: params.cmd } };
        const page = Number(params.p);
        pages.push(page);
        return {
            js: {
                total_items: 3,
                max_page_items: 3,
                data:
                    page === 1
                        ? [
                              { id: '1', stream_type: 'live' },
                              { id: '1' },
                              target,
                          ]
                        : [{ ...target, cmd: 'https://media.example/other' }],
            },
        };
    };
    const provider = createProvider(source, transport, async () => undefined);
    const favorite = resolveFavoriteMedia(source, {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: 'synthetic-library',
        sourceIncarnation: 'first',
        content: { provider: 'stalker', kind: 'live', id: '42' },
    })!;
    try {
        await assert.rejects(
            provider.resolve(favorite, new AbortController().signal),
            /ambiguous/
        );
        assert.deepEqual(pages, [1, 2]);
    } finally {
        provider.dispose();
    }
});

for (const variant of [
    'exact',
    'alias',
    'repeated',
    'gap',
    'malformed-gap',
    'initial-duplicate',
    'initial-duplicate-alias',
] as const)
    test(`Stalker pages after a coverage gap validate only exact identities (${variant})`, async () => {
        const exact =
            variant !== 'alias' && variant !== 'initial-duplicate-alias';
        const repeated = variant === 'repeated';
        const malformed = variant === 'malformed-gap';
        const gap = variant === 'gap' || malformed;
        const initialDuplicate =
            variant === 'initial-duplicate' ||
            variant === 'initial-duplicate-alias';
        const source: Source = {
            id: 'synthetic-source',
            libraryId: 'synthetic-library',
            name: 'Synthetic portal',
            provider: 'stalker',
            url: 'https://portal.example',
            endpoint: 'https://portal.example/server/load.php',
            macAddress: '00:00:00:00:00:01',
            full: false,
        };
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.action === 'create_link')
                return { js: { cmd: 'https://media.example/channel' } };
            return {
                js: {
                    total_items: gap ? 5 : repeated ? 2 : 3,
                    max_page_items: repeated ? 1 : 2,
                    data:
                        initialDuplicate && Number(params.p) === 1
                            ? [{ id: '98' }, { id: '98' }]
                            : malformed && Number(params.p) === 2
                              ? null
                              : gap && Number(params.p) < 3
                                ? [{ id: '98' }, { id: '99' }]
                                : !repeated && params.p === 1
                                  ? [{ id: '99' }]
                                  : [
                                        {
                                            id: exact ? '42' : '1042',
                                            stream_id: '42',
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
        const item = resolveFavoriteMedia(source, {
            instanceId: 'synthetic-instance',
            scope: 'shared',
            sourceId: 'synthetic-library',
            sourceIncarnation: 'first',
            content: { provider: 'stalker', kind: 'live', id: '42' },
        })!;
        try {
            const playback = provider.resolve(
                item,
                new AbortController().signal
            );
            if (exact)
                assert.equal(
                    (await playback).url,
                    'https://media.example/channel'
                );
            else await assert.rejects(playback, /unavailable/);
        } finally {
            provider.dispose();
        }
    });

test('a saved regular Stalker episode follows its stream when an earlier season appears', async () => {
    const source: Source = {
        id: 'synthetic-series-source',
        provider: 'stalker',
        name: 'Synthetic provider',
        url: 'https://portal.example',
        endpoint: 'https://portal.example/server/load.php',
        macAddress: '00:00:00:00:00:01',
        full: false,
    };
    const transport = new ProviderTransport('https://backend.example');
    const first = {
        id: '10',
        name: 'Synthetic season 1',
        cmd: 'https://media.example/first',
        series: [1],
    };
    const saved = {
        id: '20',
        name: 'Synthetic season 2',
        cmd: 'https://media.example/saved',
        series: [1],
    };
    let seasons = [saved];
    transport.request = async (_source, _route, params) => ({
        js:
            params.action === 'create_link'
                ? { cmd: params.cmd }
                : { data: params.movie_id ? seasons : [{ series_id: '42' }] },
    });
    const connect = () =>
        createProvider(source, transport, async () => undefined);
    const parent = resolveFavoriteMedia(source, {
        instanceId: 'synthetic-instance',
        scope: 'shared',
        sourceId: 'synthetic-library',
        sourceIncarnation: 'first',
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'regular',
            id: '42',
        },
    })!;
    const signal = new AbortController().signal;
    const provider = connect();
    const [episode] = await provider.episodes(parent, signal);
    provider.dispose();
    seasons = [first, saved];
    const restarted = connect();
    try {
        const data = recordProgress(
            { ...initialData(), sources: [source] },
            {
                item: episode,
                seconds: 30,
                duration: 100,
                updated: 1,
            }
        );
        const reordered = await restarted.episodes(parent, signal);
        const [inserted, original] = scopeViewingItems(reordered, data);
        assert.notEqual(inserted.id, episode.id);
        assert.equal(original.id, episode.id);
        assert.equal(
            findEpisode(episode, [inserted, original], 'stalker'),
            original
        );
        assert.equal(
            nextEpisode(episode, [inserted, original], 'stalker'),
            undefined
        );
        assert.equal((await restarted.resolve(episode, signal)).url, saved.cmd);
        seasons = [first];
        await assert.rejects(
            restarted.resolve(episode, signal),
            /no longer supplied/
        );
    } finally {
        restarted.dispose();
    }
});
