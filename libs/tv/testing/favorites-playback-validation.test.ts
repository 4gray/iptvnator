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
    pendingFavorites,
    ProviderTransport,
    queueFavorite,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import {
    identity,
    initialData,
    type Media,
    type Source,
    type UserData,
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

test('a local Xtream film or series keeps its identity when a provider reuses its ID', async () => {
    const original = {
        ...xtreamMovie(),
        raw: { details: { info: { tmdb_id: 100 } } },
    };
    const [saved, series] = favoriteItems({
        ...initialData(),
        sources: [movieSource],
        favorites: [
            original,
            {
                ...original,
                id: identity(movieSource, 'series', '42'),
                kind: 'series',
            },
        ],
    });
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_series')
            return [{ series_id: 42, tmdb_id: 200 }];
        if (params.action === 'get_series_info')
            return { episodes: { 1: [{ id: '12' }] } };
        return {
            info: { name: 'Synthetic replacement', tmdb_id: 200 },
            movie_data: { stream_id: 42, container_extension: 'mp4' },
        };
    });
    const signal = new AbortController().signal;
    assert.equal(await provider.details(saved, signal), saved);
    await assert.rejects(provider.resolve(saved, signal), /no longer matches/);
    assert.equal(await provider.details(series, signal), series);
    await assert.rejects(provider.episodes(series, signal), /unavailable/);
});

test('a conflicting receipt retires superseded edits when the server matches the final choice', () => {
    const context = {
        sourceId: scope.sourceId,
        sourceIncarnation: scope.sourceIncarnation,
        provider: 'xtream',
    } as const;
    const data = {
        ...initialData(),
        sources: [movieSource],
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
    const movie = xtreamMovie();
    const queued = [true, false, true].reduce<UserData>(
        (current, member) =>
            queueFavorite(
                current,
                movieSource,
                movie,
                member,
                context,
                movieAddress.content,
                data.favoritesConsent,
                'tv-device'
            ).data,
        data
    );
    const key = favoriteAddressKey(movieAddress);
    const [first] = queued.sharedFavorites[key].record.pending;
    assert.equal(queued.sharedFavorites[key].record.pending.length, 3);
    const result = commitFavoriteResult(
        queued,
        key,
        first.operation.operationId,
        {
            status: 'conflict',
            state: { revision: 1, member: true },
        }
    );
    assert.deepEqual(pendingFavorites(result), []);
    assert.equal(result.sharedFavorites[key].record.conflict, undefined);
    assert.deepEqual(result.sharedFavorites[key].record.state, {
        revision: 1,
        member: true,
    });
});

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
    let response: 'current' | 'offline' | 'wrong' = 'current';
    let reused = false;
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_vod_info') {
            if (response === 'offline') throw new Error('Details unavailable');
            if (response === 'wrong') return { movie_data: { stream_id: 88 } };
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
    response = 'offline';
    assert.equal(
        (await provider.resolve(loaded, signal)).url,
        'https://media.example/verified'
    );
    await assert.rejects(
        provider.resolve(structuredClone(loaded), signal),
        /no complete stream ID/
    );
    response = 'wrong';
    await assert.rejects(
        provider.resolve(loaded, signal),
        /no complete stream ID/
    );
    reused = true;
    await assert.rejects(provider.resolve(loaded, signal), /no longer matches/);
});

test('an explicit wrong series ID cannot publish Xtream episodes', async () => {
    const provider = xtreamProvider(async (_source, _route, params) => {
        assert.equal(params.action, 'get_series_info');
        return { info: { series_id: 88 }, episodes: { '1': [{ id: 101 }] } };
    });
    const series = resolveFavoriteMedia(movieSource, {
        ...scope,
        content: { provider: 'xtream', kind: 'series', id: '42' },
    });
    assert(series);
    await assert.rejects(
        provider.episodes(series, new AbortController().signal),
        /unavailable/
    );
});

test('a shared Xtream live favorite refreshes the catalog on a cache miss', async () => {
    let requests = 0;
    const provider = xtreamProvider(async (_source, _route, params) => {
        if (params.action === 'get_live_categories') return [];
        assert.equal(params.action, 'get_live_streams');
        requests++;
        if (requests === 1) return [{ stream_id: 1 }];
        return [{ stream_id: 42, tmdb_id: requests === 2 ? 100 : 200 }];
    });
    const signal = new AbortController().signal;
    await provider.catalog('live', '', 0, '', signal);
    const live = resolveFavoriteMedia(
        movieSource,
        {
            ...scope,
            content: { provider: 'xtream', kind: 'live', id: '42' },
        },
        { tmdbId: '100' }
    );
    assert(live);
    assert.match((await provider.resolve(live, signal)).url, /\/42\.m3u8$/);
    assert.equal(requests, 2);
    await assert.rejects(provider.resolve(live, signal), /no longer matches/);
    assert.equal(requests, 3);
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
    const resumed = {
        ...saved,
        raw: { ...saved.raw, sharedFavoriteResolved: true },
    };
    await assert.rejects(
        provider.resolve(resumed, new AbortController().signal),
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
    assert.equal(
        await mediaFavoriteReference(legacy, portal, {
            requireEpisodeList: true,
        }),
        null
    );
});
