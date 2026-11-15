import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    applyFavoriteOperation,
    favoriteAddressKey,
    type FavoriteAddress,
    type FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    commitFavoriteResult,
    createProvider,
    mergeFavoriteSource,
    pendingFavorites,
    ProviderTransport,
    queueFavorite,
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

test('a lost receipt does not advance the revision of an edit queued after refresh', () => {
    const data: UserData = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared',
        favoritesConsent: 'consent',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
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
