import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    importLocalFavorites,
    commitFavoriteResult,
    favoriteItems,
    isFavoriteItem,
    mediaFavoriteReference,
    mediaFavoriteSnapshot,
    mergeFavoriteSource,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteEntries,
    resolveFavoriteMedia,
    sharedFavoriteCounts,
} from '@iptvnator/tv/data-access';
import {
    type FavoriteAddress,
    favoriteAddressKey,
    m3uFavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    identity,
    hydrateUserData,
    removeSourceData,
    type Source,
} from '@iptvnator/tv/util';

import {
    source,
    context,
    liveItem,
    address,
    sharedData,
} from './favorites-fixture';

test('mediaFavoriteReference maps providers and rejects unshareable items', async () => {
    const xtream = await mediaFavoriteReference(liveItem, source);
    assert.deepEqual(xtream, {
        provider: 'xtream',
        kind: 'live',
        id: '42',
    });
    const unlinked = { ...source, libraryId: undefined };
    assert.equal(await mediaFavoriteReference(liveItem, unlinked), null);
    const episode = { ...liveItem, kind: 'episode' as const };
    assert.equal(await mediaFavoriteReference(episode, source), null);
    const invalid = { ...liveItem, providerId: 'not-a-number' };
    assert.equal(await mediaFavoriteReference(invalid, source), null);
});

test('resolveFavoriteMedia rebuilds identities matching the catalog providers', () => {
    const xtream = resolveFavoriteMedia(source, address, {
        title: 'Synthetic Channel',
    });
    assert.equal(xtream?.id, identity(source, 'live', '42'));
    const stalkerSource: Source = {
        id: 'tv-src-2',
        libraryId: 'srv-src-2',
        provider: 'stalker',
        url: 'http://stalker.example',
        name: 'Stalker',
    };
    const lazy = resolveFavoriteMedia(
        stalkerSource,
        {
            ...address,
            sourceId: 'srv-src-2',
            content: {
                provider: 'stalker',
                kind: 'series',
                id: '9',
                mode: 'lazy',
            },
        },
        { title: 'Synthetic Series' }
    );
    assert.equal(lazy?.id, identity(stalkerSource, 'series', 'movie:9'));
    assert.equal(lazy?.kind, 'series');
    assert.equal(lazy?.raw.is_series, true);
    const live = resolveFavoriteMedia(
        stalkerSource,
        {
            ...address,
            sourceId: 'srv-src-2',
            content: { provider: 'stalker', kind: 'live', id: '3' },
        },
        { title: 'Synthetic Channel' }
    );
    assert.equal(live?.id, identity(stalkerSource, 'live', 'live:3'));
    assert.equal(live?.raw.favoriteContentType, 'itv');
});

test('hydrateUserData requires consent for shared mode and preserves rows', () => {
    const base = hydrateUserData({});
    assert.equal(base.favoritesMode, 'local');
    assert.equal(base.sharedFavorites && typeof base.sharedFavorites, 'object');
    const legacy = hydrateUserData({ favoritesMode: 'shared' });
    assert.equal(legacy.favoritesMode, 'local');
    assert.equal(legacy.favoritesConsent, '');
    const enabled = hydrateUserData({
        favoritesMode: 'shared',
        favoritesConsent: 'consent-1',
        sharedFavorites: { 'row-key': { record: {} } } as never,
    });
    assert.equal(enabled.favoritesMode, 'shared');
    assert.equal(enabled.favoritesConsent, 'consent-1');
    assert('row-key' in enabled.sharedFavorites);
});

test('removeSourceData keeps shared rows inert but deletes local favorites', () => {
    const data = sharedData({ favorites: [liveItem] });
    const { data: queued } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const removed = removeSourceData(queued, 'tv-src-1');
    assert.equal(removed.favorites.length, 0);
    assert.equal(
        Object.keys(removed.sharedFavorites).length,
        1,
        'shared membership is server truth, not deleted with the TV source'
    );
});

test('mediaFavoriteSnapshot degrades to empty metadata on contract-breaking titles', () => {
    const broken = { ...liveItem, title: 'ab' };
    assert.deepEqual(mediaFavoriteSnapshot(broken), {});
});

test('resolveFavoriteEntries resolves m3u rows by playlist url hash', async () => {
    const m3uSource: Source = {
        id: 'tv-src-3',
        libraryId: 'srv-src-3',
        provider: 'm3u',
        url: 'http://playlist.example',
        name: 'List',
        m3uItems: [
            {
                url: 'http://media.example/ch',
                name: 'Synthetic Channel',
                tvg: {},
            },
        ],
    };
    const reference = await m3uFavoriteReference('http://media.example/ch');
    const m3uAddress: FavoriteAddress = {
        ...address,
        sourceId: 'srv-src-3',
        content: reference,
    };
    const entries = [
        {
            address: m3uAddress,
            state: { revision: 1, member: true },
        },
    ];
    const media = await resolveFavoriteEntries(m3uSource, entries);
    const item = media.get(favoriteAddressKey(m3uAddress));
    assert.equal(item?.providerId, 'http://media.example/ch');
    assert.equal(item?.kind, 'live');
    assert.equal(item?.title, 'Synthetic Channel');
});

test('counts report members, pending and conflicts for the settings status', () => {
    const data = sharedData();
    const { data: queued } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    assert.deepEqual(sharedFavoriteCounts(queued), {
        members: 1,
        pending: 1,
        conflicts: 0,
    });
});

test('a matching conflict preserves a later remove', () => {
    const data = sharedData();
    const first = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        'tv-1'
    ).data;
    const key = favoriteAddressKey(address);
    const id =
        first.sharedFavorites[key].record.pending[0].operation.operationId;
    const queued = queueFavorite(
        first,
        source,
        liveItem,
        false,
        context,
        address.content,
        data.favoritesConsent,
        'tv-1'
    ).data;
    const result = commitFavoriteResult(queued, key, id, {
        status: 'conflict',
        state: { revision: 5, member: true },
    }).data;
    assert.equal(result.sharedFavorites[key].record.pending.length, 1);
    assert.equal(result.sharedFavorites[key].record.state.member, false);
});

test('shared removal hides the local copy until sharing is disabled', () => {
    const data = sharedData({ favorites: [liveItem] });
    const queued = queueFavorite(
        data,
        source,
        liveItem,
        false,
        context,
        address.content,
        data.favoritesConsent,
        'tv-1'
    ).data;
    assert.equal(isFavoriteItem(queued, liveItem), false);
    assert.deepEqual(favoriteItems(queued), []);
    assert.deepEqual(queued.favorites, [liveItem]);
    assert.deepEqual(favoriteItems({ ...queued, favoritesMode: 'local' }), [
        liveItem,
    ]);
});

test('disconnected and foreign-library rows neither project nor deliver', () => {
    const data = sharedData();
    const queued = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        'tv-1'
    ).data;
    for (const changed of [
        { ...queued, library: undefined },
        { ...queued, library: { ...queued.library!, instanceId: 'other' } },
        { ...queued, sources: [{ ...source, libraryId: undefined }] },
    ]) {
        assert.deepEqual(favoriteItems(changed), []);
        assert.deepEqual(pendingFavorites(changed), []);
    }
});

test('Stalker series round trips preserve mode and embedded episode numbers', async () => {
    const stalker = { ...source, provider: 'stalker' as const };
    for (const mode of ['regular', 'embedded', 'lazy'] as const) {
        const content = {
            provider: 'stalker' as const,
            kind: 'series' as const,
            mode,
            id: '42',
        };
        const media = resolveFavoriteMedia(
            stalker,
            { ...address, content },
            { episodes: [1, 2] }
        )!;
        assert.deepEqual(await mediaFavoriteReference(media, stalker), content);
        if (mode === 'embedded')
            assert.deepEqual(
                mediaFavoriteSnapshot(media, content).episodes,
                [1, 2]
            );
    }
});

test('imports respect a concurrent server removal without retrying it', () => {
    const data = sharedData();
    const queued = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId,
        true
    ).data;
    const key = favoriteAddressKey(address);
    const result = commitFavoriteResult(
        queued,
        key,
        queued.sharedFavorites[key].record.pending[0].operation.operationId,
        { status: 'conflict', state: { revision: 3, member: false } }
    ).data;
    assert.equal(result.sharedFavorites[key].record.state.member, false);
    assert.deepEqual(result.sharedFavorites[key].record.pending, []);
});

test('import cannot acquire a later consent while awaiting server context', async () => {
    const start = sharedData({ favorites: [liveItem] });
    let data = start;
    const imported = await importLocalFavorites(
        start,
        () => data,
        async (change) => {
            data = change(data);
        },
        async () => {
            data = { ...data, favoritesConsent: 'new-consent' };
            return { context, entries: [] };
        }
    );
    assert.equal(imported, 0);
    assert.deepEqual(data.sharedFavorites, {});
});

test('receiving a server removal hides the matching retained local favorite', async () => {
    const data = sharedData({ favorites: [liveItem] });
    const entries = [{ address, state: { revision: 2, member: false } }];
    const media = await resolveFavoriteEntries(source, entries);
    const next = mergeFavoriteSource(data, source, context, entries, media);
    assert.deepEqual(favoriteItems(next), []);
    assert.deepEqual(next.favorites, data.favorites);
});
