import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    favoriteItems,
    mergeFavoriteSource,
    ProviderTransport,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import { initialData, type Media, type Source } from '@iptvnator/tv/util';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';

const portal: Source = {
    id: 'synthetic-source',
    libraryId: 'synthetic-library-source',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    endpoint: 'https://portal.example/server/load.php',
    macAddress: '00:00:00:00:00:01',
    full: false,
    token: 'synthetic-old',
};
const address: FavoriteAddress = {
    instanceId: 'synthetic-server',
    scope: 'shared',
    sourceId: portal.libraryId!,
    sourceIncarnation: 'generation',
    content: { provider: 'stalker', kind: 'live', id: '42' },
};
const signal = new AbortController().signal;

test('Stalker restarts season pagination after session repair before verifying episodes', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake')
            return { js: { token: 'synthetic-new', random: 'synthetic' } };
        if (params.action === 'get_profile')
            return { js: { id: 1, status: 0 } };
        if (!params.movie_id)
            return { js: { total_items: 1, data: [{ id: '42' }] } };
        const old = params.token === 'synthetic-old';
        if (old && params.p === 2) return 'Authorization failed.';
        return {
            js: {
                total_items: 2,
                data: [
                    {
                        id: String(params.p),
                        name: `Season ${params.p}`,
                        series: [1],
                        cmd: `https://media.example/${old ? 'old' : 'new'}/${params.p}`,
                    },
                ],
            },
        };
    };
    const provider = createProvider(
        { ...portal },
        transport,
        async () => undefined
    );
    const item = resolveFavoriteMedia(portal, {
        ...address,
        content: {
            provider: 'stalker',
            kind: 'series',
            mode: 'regular',
            id: '42',
        },
    });
    assert(item);
    try {
        const episodes = await provider.episodes(item, signal);
        assert.equal(episodes.length, 2);
        assert(
            episodes.every((episode) =>
                String(episode.raw.cmd).includes('/new/')
            )
        );
    } finally {
        provider.dispose();
    }
});

test('Stalker stops after a repaired session rejects the shared link again', async () => {
    let handshakes = 0;
    let links = 0;
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake') {
            assert(++handshakes < 3, 'Repeated session repair must terminate.');
            return {
                js: {
                    token: `synthetic-token-${handshakes}`,
                    random: 'synthetic',
                },
            };
        }
        if (params.action === 'get_profile')
            return { js: { id: 1, status: 0 } };
        if (params.action === 'create_link') {
            links++;
            return 'Authorization failed.';
        }
        return {
            js: [
                {
                    id: '42',
                    cmd: 'https://media.example/current',
                    use_http_tmp_link: 1,
                },
            ],
        };
    };
    const provider = createProvider(
        { ...portal },
        transport,
        async () => undefined
    );
    const item = resolveFavoriteMedia(portal, address);
    assert(item);
    try {
        await assert.rejects(
            provider.resolve(item, signal),
            /repaired playback session/
        );
        assert.equal(handshakes, 1);
        assert.equal(links, 2);
    } finally {
        provider.dispose();
    }
});

test('Stalker restarts every page of a legacy alias lookup after session repair', async () => {
    const commands: string[] = [];
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'handshake')
            return { js: { token: 'synthetic-new', random: 'synthetic' } };
        if (params.action === 'get_profile')
            return { js: { id: 1, status: 0 } };
        if (params.action === 'create_link') {
            commands.push(String(params.cmd));
            return { js: { cmd: params.cmd } };
        }
        if (params.action !== 'get_ordered_list') return { js: [] };
        const old = params.token === 'synthetic-old';
        if (old && params.p === 2) return 'Authorization failed.';
        return {
            js: {
                total_items: 2,
                max_page_items: 1,
                data: [
                    params.p === 1
                        ? {
                              id: '1042',
                              stream_id: '42',
                              cmd: `https://media.example/${old ? 'old' : 'new'}`,
                              use_http_tmp_link: 1,
                          }
                        : { id: '99', cmd: 'https://media.example/other' },
                ],
            },
        };
    };
    const provider = createProvider(
        { ...portal },
        transport,
        async () => undefined
    );
    const item = resolveFavoriteMedia(portal, address);
    assert(item);
    try {
        assert.equal(
            (await provider.resolve(item, signal)).url,
            'https://media.example/new'
        );
        assert.deepEqual(commands, ['https://media.example/new']);
    } finally {
        provider.dispose();
    }
});

for (const temporary of [false, true])
    test(`verified Stalker radio honors its temporary-link evidence (${temporary})`, async () => {
        let links = 0;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'create_link') {
                links++;
                return { js: { cmd: 'https://media.example/temporary' } };
            }
            return {
                js: [
                    {
                        id: '42',
                        cmd: 'ffmpeg https://media.example/radio',
                        ...(temporary ? { use_load_balancing: '1' } : {}),
                    },
                ],
            };
        };
        const provider = createProvider(
            { ...portal },
            transport,
            async () => undefined
        );
        const item = resolveFavoriteMedia(portal, {
            ...address,
            content: { provider: 'stalker', kind: 'radio', id: '42' },
        });
        assert(item);
        try {
            assert.equal(
                (await provider.resolve(item, signal)).url,
                `https://media.example/${temporary ? 'temporary' : 'radio'}`
            );
            assert.equal(links, temporary ? 1 : 0);
        } finally {
            provider.dispose();
        }
    });

for (const kind of ['movie', 'live'] as const)
    for (const reverse of [false, true])
        test(`Xtream ${kind} rejects sparse playback among contradictory same-ID rows (reverse ${reverse})`, async () => {
            const source: Source = { ...portal, provider: 'xtream' };
            const catalog = [
                { stream_id: 42, tmdb_id: 100 },
                {
                    stream_id: 42,
                    direct_source: 'https://media.example/ambiguous',
                },
                { stream_id: 42, tmdb_id: 200, container_extension: 'mp4' },
            ];
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async (_source, _route, params) =>
                params.action === 'get_vod_info'
                    ? {}
                    : reverse
                      ? [...catalog].reverse()
                      : catalog;
            const provider = createProvider(
                source,
                transport,
                async () => undefined
            );
            const item = resolveFavoriteMedia(
                source,
                { ...address, content: { provider: 'xtream', kind, id: '42' } },
                { tmdbId: '100' }
            );
            assert(item);
            await assert.rejects(
                provider.resolve(item, signal),
                /no longer matches/
            );
        });

test('a confirmed-missing shared M3U favorite hides every exact archived URL copy until opt-out', async () => {
    const url = 'https://media.example/missing';
    const source: Source = { ...portal, provider: 'm3u' };
    const content = await m3uFavoriteReference(url);
    const scope = { ...address, content };
    const key = favoriteAddressKey(scope);
    const item: Media = {
        id: 'synthetic-original',
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: 'Synthetic missing channel',
        raw: { url },
    };
    const favorites = [
        item,
        { ...item, id: 'synthetic-duplicate' },
        { ...item, id: 'synthetic-other', providerId: `${url}-other` },
    ];
    const data = {
        ...initialData(),
        sources: [source],
        favorites,
        favoritesMode: 'shared' as const,
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    const context = {
        sourceId: address.sourceId,
        sourceIncarnation: address.sourceIncarnation,
        provider: source.provider,
    };
    const entries = [{ address: scope, state: { member: true, revision: 1 } }];
    const missing = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        new Map(),
        new Map([[key, item]])
    );
    assert.deepEqual(
        favoriteItems(missing).map((row) => row.id),
        ['synthetic-other']
    );
    assert.deepEqual(missing.favorites, favorites);
    assert.deepEqual(
        favoriteItems({ ...missing, favoritesMode: 'local' }),
        favorites
    );
    const retry = mergeFavoriteSource(
        missing,
        source,
        context,
        entries,
        undefined
    );
    assert.deepEqual(
        favoriteItems(retry).map((row) => row.id),
        ['synthetic-other']
    );
    const optimistic = {
        ...missing,
        sharedFavorites: {
            ...missing.sharedFavorites,
            [key]: { ...missing.sharedFavorites[key], media: item },
        },
    };
    assert.deepEqual(
        favoriteItems(optimistic).map((row) => row.id),
        ['synthetic-other']
    );
    const recovered = mergeFavoriteSource(
        retry,
        source,
        context,
        entries,
        new Map([[key, item]])
    );
    assert.equal(
        favoriteItems(recovered).filter((row) => row.providerId === url).length,
        1
    );
});
