import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    applyFavoriteOperation,
    favoriteAddressKey,
    m3uFavoriteReference,
    type FavoriteAddress,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    commitFavoriteResult,
    createProvider,
    favoriteDecisions,
    favoriteItems,
    mediaFavoriteReference,
    mediaFavoriteSnapshot,
    mergeFavoriteSource,
    pendingFavorites,
    ProviderTransport,
    queueFavorite,
    resolveFavoriteConflict,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import { initialData, type Source, type UserData } from '@iptvnator/tv/util';

const source: Source = {
    id: 'tv-source',
    libraryId: 'source',
    name: 'Synthetic provider',
    provider: 'xtream',
    url: 'https://portal.example',
};
const address: FavoriteAddress = {
    instanceId: 'server',
    scope: 'shared',
    sourceId: 'source',
    sourceIncarnation: 'generation',
    content: { provider: 'xtream', kind: 'movie', id: '42' },
};
const context: FavoriteSourceContext = {
    sourceId: address.sourceId,
    sourceIncarnation: address.sourceIncarnation,
    provider: 'xtream',
};

function sharedData(): UserData {
    return {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared',
        favoritesConsent: 'consent',
        favoritesDeviceId: 'tv-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
}

test('a lost receipt does not advance the revision of an edit queued after refresh', () => {
    const data = sharedData();
    const movie = resolveFavoriteMedia(source, address);
    assert(movie);
    const queue = (current: UserData, member: boolean) =>
        queueFavorite(
            current,
            source,
            movie,
            member,
            context,
            address.content,
            'consent',
            'tv-device'
        );
    const added = queue(data, true);
    const [first] = added.entry.record.pending;
    const lostReceipt = applyFavoriteOperation(
        { revision: 0, member: false },
        first.operation
    );
    const pulled = mergeFavoriteSource(
        added.data,
        source,
        context,
        [{ address, state: lostReceipt.state }],
        undefined
    );
    const removed = queue(pulled, false);
    const retried = commitFavoriteResult(
        removed.data,
        favoriteAddressKey(address),
        first.operation.operationId,
        lostReceipt
    );
    const [{ entry }] = pendingFavorites(retried);
    assert.equal(
        entry.record.pending[0].operation.expectedRevision,
        lostReceipt.state.revision
    );
    assert.equal(
        applyFavoriteOperation(
            lostReceipt.state,
            entry.record.pending[0].operation
        ).status,
        'applied'
    );
});

test('sparse Xtream details cannot bypass conflicting evidence in the browse catalog', async () => {
    const transport = new ProviderTransport('https://backend.example');
    let catalogReads = 0;
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_categories') return [];
        if (params.action === 'get_vod_info')
            return {
                movie_data: {
                    stream_id: 42,
                    direct_source: 'https://media.example/unverified',
                },
            };
        assert.equal(params.action, 'get_vod_streams');
        catalogReads++;
        return catalogReads === 1
            ? [{ stream_id: 42, tmdb_id: 200 }]
            : [{ stream_id: 42 }];
    };
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    await provider.catalog('movie', '', 0, '', signal);
    const movie = resolveFavoriteMedia(source, address, { tmdbId: '100' });
    assert(movie);
    await assert.rejects(provider.resolve(movie, signal), /no longer matches/);
});

test('different Xtream favorites with the same provider ID require an explicit choice', () => {
    const key = favoriteAddressKey(address);
    const data = sharedData();
    const local = { title: 'Synthetic TV film', tmdbId: '100' };
    const server = { title: 'Synthetic server film', tmdbId: '200' };
    const queued = queueFavorite(
        data,
        source,
        local,
        true,
        context,
        address.content,
        'consent',
        'tv-device'
    );
    const operation = queued.entry.record.pending[0].operation;
    const conflict = commitFavoriteResult(
        queued.data,
        key,
        operation.operationId,
        {
            status: 'conflict',
            state: { member: true, revision: 2, snapshot: server },
        }
    );
    assert.equal(pendingFavorites(conflict).length, 0);
    assert.equal(favoriteDecisions(conflict)[0].title, local.title);
    assert.equal(favoriteDecisions(conflict)[0].serverTitle, server.title);
    assert.equal(
        favoriteItems(resolveFavoriteConflict(conflict, key, false))[0].title,
        server.title
    );
    const [retry] = pendingFavorites(
        resolveFavoriteConflict(conflict, key, true)
    );
    assert.equal(retry.entry.record.pending[0].operation.expectedRevision, 2);
    assert.equal(
        retry.entry.record.pending[0].operation.snapshot?.tmdbId,
        local.tmdbId
    );
});

test('an agreeing receipt retains the locally resolved M3U card', async () => {
    const playlist = { ...source, provider: 'm3u' as const };
    const linked = { ...context, provider: 'm3u' as const };
    const data = {
        ...sharedData(),
        sources: [playlist],
        sharedFavoriteContexts: { [linked.sourceId]: linked },
    };
    const url = 'https://media.example/live';
    const content = await m3uFavoriteReference(url);
    const item = {
        id: 'synthetic-live',
        providerId: url,
        sourceId: playlist.id,
        kind: 'live' as const,
        title: 'Synthetic channel',
        raw: { url },
    };
    const queued = queueFavorite(
        data,
        playlist,
        item,
        true,
        linked,
        content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const result = commitFavoriteResult(
        queued.data,
        favoriteAddressKey(queued.entry.address),
        queued.entry.record.pending[0].operation.operationId,
        {
            status: 'conflict',
            state: { revision: 1, member: true },
        }
    );
    assert.equal(pendingFavorites(result).length, 0);
    assert.equal(favoriteItems(result)[0].providerId, url);
});

test('an unavailable Xtream catalog cannot authorize playback from unverified details', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_vod_info')
            return {
                movie_data: { stream_id: 42, container_extension: 'mp4' },
            };
        throw new Error('Catalog unavailable');
    };
    const provider = createProvider(source, transport, async () => undefined);
    const favorite = resolveFavoriteMedia(source, address, { tmdbId: '100' });
    assert(favorite);
    await assert.rejects(
        provider.resolve(favorite, new AbortController().signal),
        /Catalog unavailable/
    );
});

test('a TV-only Xtream favorite retains its saved playback fields after a sparse refresh', async () => {
    const favorite = resolveFavoriteMedia(source, address);
    assert(favorite);
    favorite.raw = {
        details: {
            info: { tmdb_id: 100 },
            movie_data: {
                stream_id: 42,
                direct_source: 'https://media.example/original',
            },
        },
    };
    const [saved] = favoriteItems({
        ...initialData(),
        sources: [source],
        favorites: [favorite],
    });
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_vod_info'
            ? { info: { tmdb_id: 100 } }
            : [{ stream_id: 42, tmdb_id: 100 }];
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    const detail = await provider.details(saved, signal);
    assert.equal(
        (await provider.resolve(detail, signal)).url,
        'https://media.example/original'
    );
});

test('Xtream shared projection keeps local identity and preserves metadata when details disagree with the catalog', async () => {
    const local = resolveFavoriteMedia(source, address, {
        title: 'Synthetic original',
        tmdbId: '100',
    });
    assert(local);
    const entries = [
        {
            address,
            state: {
                member: true,
                revision: 1,
                snapshot: { title: local.title },
            },
        },
    ];
    const data = mergeFavoriteSource(
        { ...sharedData(), favorites: [local] },
        source,
        context,
        entries,
        await resolveFavoriteEntries(source, entries)
    );
    const [favorite] = favoriteItems(data);
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_vod_info'
            ? {
                  info: { name: 'Synthetic replacement' },
                  movie_data: { stream_id: 42 },
              }
            : [{ stream_id: 42, tmdb_id: 200 }];
    const provider = createProvider(source, transport, async () => undefined);
    const signal = new AbortController().signal;
    assert.equal(await provider.details(favorite, signal), favorite);
    await assert.rejects(
        provider.resolve(favorite, signal),
        /no longer matches/
    );
});

test('Stalker saves the live genre and uses it as an exact-ID fallback', async () => {
    const portal = { ...source, provider: 'stalker' as const, full: false };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => ({
        js:
            params.genre === '51'
                ? {
                      total_items: 1,
                      data: [
                          {
                              id: '42',
                              tv_genre_id: '51',
                              cmd: 'https://media.example/live',
                              use_http_tmp_link: 0,
                              wowza_tmp_link: 0,
                          },
                      ],
                  }
                : [],
    });
    const provider = createProvider(portal, transport, async () => undefined);
    const signal = new AbortController().signal;
    const [channel] = (await provider.catalog('live', '51', 0, '', signal))
        .items;
    assert.equal(channel.category, '51');
    const content = await mediaFavoriteReference(channel, portal);
    assert(content);
    const snapshot = mediaFavoriteSnapshot(
        { ...channel, category: undefined },
        content
    );
    assert.equal(snapshot.categoryId, '51');
    const favorite = resolveFavoriteMedia(
        portal,
        { ...address, content },
        snapshot
    );
    assert(favorite);
    assert.equal(
        (await provider.resolve(favorite, signal)).url,
        'https://media.example/live'
    );
});

test('Stalker declines a bulk or genre alias when the global scan cannot finish', async () => {
    const portal = { ...source, provider: 'stalker' as const, full: false };
    const command = {
        cmd: 'https://media.example/channel',
        use_http_tmp_link: 0,
        wowza_tmp_link: 0,
    };
    const alias = { ...command, id: '1042', stream_id: '42' };
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) => {
        if (params.action === 'get_all_channels' || params.genre === '51')
            return { js: { data: [alias], total_items: 1 } };
        return {
            js: {
                total_items: 21,
                max_page_items: 1,
                data: [
                    Number(params.p) < 21
                        ? {
                              ...command,
                              id: String(params.p),
                              stream_id: String(params.p),
                          }
                        : { ...command, id: '42' },
                ],
            },
        };
    };
    const provider = createProvider(portal, transport, async () => undefined);
    const favorite = resolveFavoriteMedia(
        portal,
        {
            ...address,
            content: { provider: 'stalker', kind: 'live', id: '42' },
        },
        { categoryId: '51' }
    );
    assert(favorite);
    await assert.rejects(
        provider.resolve(favorite, new AbortController().signal),
        /unavailable/
    );
});
