import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    favoriteAddressKey,
    m3uFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    favoriteItems,
    mergeFavoriteSource,
    queueFavorite,
} from '@iptvnator/tv/data-access';
import { initialData, type Media, type Source } from '@iptvnator/tv/util';

test('a fresh M3U lookup updates availability after a newer save ACK without reverting membership', async () => {
    const url = 'https://media.example/returning';
    const source: Source = {
        id: 'synthetic-source',
        libraryId: 'synthetic-shared-source',
        name: 'Synthetic playlist',
        provider: 'm3u',
        url: 'https://playlist.example/list.m3u',
    };
    const context = {
        sourceId: source.libraryId!,
        sourceIncarnation: 'generation',
        provider: 'm3u' as const,
    };
    const address = {
        instanceId: 'synthetic-server',
        scope: 'shared' as const,
        sourceId: context.sourceId,
        sourceIncarnation: context.sourceIncarnation,
        content: await m3uFavoriteReference(url),
    };
    const key = favoriteAddressKey(address);
    const entries = [{ address, state: { member: true, revision: 1 } }];
    const data = {
        ...initialData(),
        sources: [source],
        favoritesMode: 'shared' as const,
        favoritesConsent: 'synthetic-consent',
        library: {
            instanceId: address.instanceId,
            url: 'https://library.example',
            token: '',
            lastSync: 0,
            originals: {},
        },
    };
    const missing = mergeFavoriteSource(
        data,
        source,
        context,
        entries,
        new Map()
    );
    const acknowledged = mergeFavoriteSource(
        missing,
        source,
        context,
        [{ address, state: { member: true, revision: 2 } }],
        undefined
    );
    assert.equal(acknowledged.sharedFavorites[key].m3uMissing, true);
    const item: Media = {
        id: 'synthetic-channel',
        sourceId: source.id,
        providerId: url,
        kind: 'live',
        title: 'Synthetic returning channel',
        raw: { url },
    };
    const queued = queueFavorite(
        acknowledged,
        source,
        item,
        true,
        context,
        address.content,
        data.favoritesConsent,
        'synthetic-device'
    ).data;
    assert.equal(queued.sharedFavorites[key].m3uMissing, false);
    assert.equal(favoriteItems(queued)[0]?.providerId, url);
    const confirmedMissing = mergeFavoriteSource(
        queued,
        source,
        context,
        [{ address, state: { member: true, revision: 2 } }],
        new Map()
    );
    assert.deepEqual(favoriteItems(confirmedMissing), []);
    const imported = queueFavorite(
        acknowledged,
        source,
        item,
        true,
        context,
        address.content,
        data.favoritesConsent,
        'synthetic-device',
        { importing: true }
    ).data;
    assert.deepEqual(favoriteItems(imported), []);
    const resolved = mergeFavoriteSource(
        acknowledged,
        source,
        context,
        entries,
        new Map([[key, item]])
    );
    assert.equal(resolved.sharedFavorites[key].m3uMissing, false);
    assert.equal(resolved.sharedFavorites[key].record.base.revision, 2);
    assert.equal(resolved.sharedFavorites[key].record.state.member, true);
    assert.equal(favoriteItems(resolved)[0]?.providerId, url);
    const failed = mergeFavoriteSource(
        resolved,
        source,
        context,
        entries,
        undefined
    );
    assert.equal(failed.sharedFavorites[key].m3uMissing, false);
    const removed = mergeFavoriteSource(
        resolved,
        source,
        context,
        [{ address, state: { member: false, revision: 3 } }],
        new Map()
    );
    const stale = mergeFavoriteSource(
        removed,
        source,
        context,
        entries,
        new Map([[key, item]])
    );
    assert.equal(stale.sharedFavorites[key].record.base.revision, 3);
    assert.equal(stale.sharedFavorites[key].record.state.member, false);
    assert.deepEqual(favoriteItems(stale), []);
});
