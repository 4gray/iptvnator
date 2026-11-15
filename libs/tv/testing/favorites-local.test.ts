import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    disconnectLibrary,
    favoriteItems,
    mergeFavoriteSource,
    queueFavorite,
    resolveFavoriteEntries,
    restoreLocalFavoriteEdits,
} from '@iptvnator/tv/data-access';
import type {
    FavoriteAddress,
    FavoriteSourceContext,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    identity,
    initialData,
    type Media,
    type Source,
} from '@iptvnator/tv/util';

test('a refreshed Stalker removal survives switching back to local favorites', async () => {
    const source: Source = {
        id: 'tv-source',
        libraryId: 'server-source',
        name: 'Synthetic portal',
        provider: 'stalker',
        url: 'https://portal.example',
    };
    const context: FavoriteSourceContext = {
        sourceId: 'server-source',
        sourceIncarnation: 'source-generation',
        provider: 'stalker',
    };
    const address: FavoriteAddress = {
        instanceId: 'test-server',
        scope: 'shared',
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content: { provider: 'stalker', kind: 'live', id: '42' },
    };
    const channel: Media = {
        id: identity(source, 'live', 'live:1042'),
        sourceId: source.id,
        providerId: '1042',
        kind: 'live',
        title: 'Synthetic channel',
        raw: { id: '1042', stream_id: '42', origin: 'itv' },
    };
    const localOnly: Media = {
        ...channel,
        id: identity(source, 'live', 'live:local/only'),
        providerId: 'local/only',
        raw: { id: 'local/only', origin: 'itv' },
    };
    const data = {
        ...initialData(),
        sources: [source],
        favorites: [channel, localOnly],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'consent',
        favoritesDeviceId: 'tv-device',
        sharedFavoriteContexts: { [context.sourceId]: context },
        library: {
            url: 'https://library.example',
            token: '',
            instanceId: address.instanceId,
            lastSync: 0,
            originals: {},
        },
    };
    const pending = queueFavorite(
        data,
        source,
        channel,
        false,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    ).data;
    const entries = [{ address, state: { revision: 1, member: true } }];
    const media = await resolveFavoriteEntries(source, entries);
    const refreshed = mergeFavoriteSource(
        pending,
        source,
        context,
        entries,
        media
    );

    assert.notEqual(
        Object.values(refreshed.sharedFavorites)[0].media?.id,
        channel.id
    );
    assert.deepEqual(favoriteItems(refreshed), [localOnly]);
    assert.deepEqual(restoreLocalFavoriteEdits(refreshed).favorites, [
        localOnly,
    ]);
    assert.deepEqual(disconnectLibrary(refreshed).favorites, [localOnly]);
    assert.deepEqual(refreshed.favorites, [channel, localOnly]);
});
