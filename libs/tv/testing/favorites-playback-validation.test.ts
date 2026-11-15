import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    commitFavoriteResult,
    createProvider,
    favoriteItems,
    mediaFavoriteReference,
    mediaFavoriteSnapshot,
    ProviderTransport,
    queueFavorite,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

const movieSource: Source = {
    id: 'tv-source',
    libraryId: 'server-source',
    name: 'Synthetic source',
    provider: 'xtream',
    url: 'https://portal.example',
};
const scope = {
    instanceId: 'server',
    scope: 'shared',
    sourceId: 'server-source',
    sourceIncarnation: 'generation',
} as const;
const movieAddress: FavoriteAddress = {
    ...scope,
    content: { provider: 'xtream', kind: 'movie', id: '42' },
};
const portal: Source = {
    ...movieSource,
    provider: 'stalker',
    full: false,
};

function xtreamMovie() {
    const item = resolveFavoriteMedia(movieSource, movieAddress, {
        title: 'Synthetic movie',
        tmdbId: '100',
    });
    assert(item);
    return item;
}

function xtreamProvider(request: ProviderTransport['request']) {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = request;
    return createProvider(movieSource, transport, async () => undefined);
}

test('Xtream validates metadata at the root of a playable details response', async () => {
    const item = xtreamMovie();
    assert.equal(
        mediaFavoriteSnapshot(
            { ...item, raw: { details: { tmdb_id: 100 } } },
            movieAddress.content
        ).tmdbId,
        '100'
    );
    const provider = xtreamProvider(async (_source, _route, params) => {
        assert.equal(params.action, 'get_vod_info');
        return { stream_id: 42, tmdb_id: 200, container_extension: 'mp4' };
    });
    await assert.rejects(
        provider.resolve(item, new AbortController().signal),
        /no longer matches/
    );
});

test('wrong-ID Xtream details without playback fields defer to the matching catalog row', async () => {
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_vod_info')
            return { movie_data: { stream_id: 88 }, info: { tmdb_id: 200 } };
        assert.equal(params.action, 'get_vod_streams');
        return [{ stream_id: 42, tmdb_id: 100, container_extension: 'mp4' }];
    });
    const { url } = await provider.resolve(
        xtreamMovie(),
        new AbortController().signal
    );
    assert.match(url, /\/42\.mp4$/);
});

test('an unplayable conflicting Xtream catalog row still blocks a sparse duplicate', async () => {
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_vod_info')
            throw new Error('Details unavailable');
        assert.equal(params.action, 'get_vod_streams');
        return [
            { stream_id: 42, tmdb_id: 200 },
            {
                stream_id: 42,
                direct_source: 'https://media.example/unverified',
            },
        ];
    });
    await assert.rejects(
        provider.resolve(xtreamMovie(), new AbortController().signal),
        /no longer matches/
    );
});

test('validated Xtream details cover a temporary provider failure without masking a fresh conflict', async () => {
    let detailsAvailable = true;
    let reused = false;
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_vod_info') {
            if (!detailsAvailable) throw new Error('Details unavailable');
            return {
                info: { tmdb_id: 100 },
                movie_data: {
                    stream_id: 42,
                    direct_source: 'https://media.example/verified',
                },
            };
        }
        assert.equal(params.action, 'get_vod_streams');
        return reused
            ? [{ stream_id: 42, tmdb_id: 200 }]
            : [{ stream_id: 42, tmdb_id: 100 }];
    });
    const signal = new AbortController().signal;
    const loaded = await provider.details(xtreamMovie(), signal);
    detailsAvailable = false;
    assert.equal(
        (await provider.resolve(loaded, signal)).url,
        'https://media.example/verified'
    );
    await assert.rejects(
        provider.resolve(structuredClone(loaded), signal),
        /no complete stream ID/
    );
    reused = true;
    await assert.rejects(provider.resolve(loaded, signal), /no longer matches/);
});

test('a shared Xtream live favorite refreshes the catalog on a cache miss', async () => {
    let requests = 0;
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_live_categories') return [];
        assert.equal(params.action, 'get_live_streams');
        requests++;
        return requests === 1 ? [{ stream_id: 1 }] : [{ stream_id: 42 }];
    });
    const signal = new AbortController().signal;
    await provider.catalog('live', '', 0, '', signal);
    const live = resolveFavoriteMedia(movieSource, {
        ...scope,
        content: { provider: 'xtream', kind: 'live', id: '42' },
    });
    assert(live);
    assert.match((await provider.resolve(live, signal)).url, /\/42\.m3u8$/);
    assert.equal(requests, 2);
});

test('a newly acknowledged Stalker favorite rechecks the provider before playing', async () => {
    const content = { provider: 'stalker', kind: 'live', id: '42' } as const;
    const context = {
        sourceId: scope.sourceId,
        sourceIncarnation: scope.sourceIncarnation,
        provider: 'stalker',
    } as const;
    const channel: Media = {
        id: identity(portal, 'live', 'live:42'),
        sourceId: portal.id,
        providerId: '42',
        kind: 'live',
        title: 'Synthetic channel',
        raw: {
            id: '42',
            origin: 'itv',
            cmd: 'https://media.example/stale',
            use_http_tmp_link: 0,
            wowza_tmp_link: 0,
        },
    };
    const data = {
        ...initialData(),
        sources: [portal],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            instanceId: scope.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    const queued = queueFavorite(
        data,
        portal,
        channel,
        true,
        context,
        content,
        'consent',
        'tv-device'
    );
    const { operation } = queued.entry.record.pending[0];
    const [saved] = favoriteItems(
        commitFavoriteResult(
            queued.data,
            favoriteAddressKey(queued.entry.address),
            operation.operationId,
            {
                status: 'applied',
                state: {
                    revision: 1,
                    member: true,
                    snapshot: operation.snapshot,
                },
            }
        )
    );
    assert.deepEqual(saved.raw.sharedReference, content);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async () => ({ js: [] });
    const provider = createProvider(portal, transport, async () => undefined);
    await assert.rejects(
        provider.resolve(saved, new AbortController().signal),
        /unavailable/
    );
});

test('embedded Stalker favorites only share a usable episode list', async () => {
    const content = {
        provider: 'stalker',
        kind: 'series',
        id: '42',
        mode: 'embedded',
    } as const;
    const series: Media = {
        id: identity(portal, 'series', 'movie:42'),
        sourceId: portal.id,
        providerId: '42',
        kind: 'series',
        title: 'Synthetic series',
        raw: { id: '42', origin: 'vod' },
    };
    for (const episodes of [
        [0, 'invalid', false],
        Array.from({ length: 2001 }, (_, index) => index + 1),
    ]) {
        const local = { ...series, raw: { ...series.raw, series: episodes } };
        assert.equal(await mediaFavoriteReference(local, portal), null);
    }
    const valid = {
        ...series,
        category: 'invalid\ncategory',
        raw: { ...series.raw, series: [1, '2'] },
    };
    assert.deepEqual(await mediaFavoriteReference(valid, portal), content);
    assert.deepEqual(mediaFavoriteSnapshot(valid, content).episodes, [1, 2]);
    const legacy = resolveFavoriteMedia(portal, { ...scope, content });
    assert(legacy);
    assert.deepEqual(await mediaFavoriteReference(legacy, portal), content);
});
