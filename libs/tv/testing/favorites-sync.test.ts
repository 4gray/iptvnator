import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    importLocalFavorites,
    clearFavoriteIntents,
    commitFavoriteResult,
    resolveFavoriteConflict,
    isSharedFavorite,
    mergeFavoriteSource,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteEntries,
    serverMemberKeys,
    sharedFavoriteMedia,
} from '@iptvnator/tv/data-access';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';

import {
    source,
    context,
    liveItem,
    address,
    sharedData,
} from './favorites-fixture';

test('queueFavorite writes an optimistic member row with a pending intent, local favorites untouched', () => {
    const data = sharedData({ favorites: [liveItem] });
    const { data: next, entry } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const key = favoriteAddressKey(address);
    assert.equal(entry.record.state.member, true);
    assert.equal(entry.record.state.revision, 1);
    assert.equal(entry.record.pending.length, 1);
    assert.equal(entry.record.pending[0].consentGeneration, 'consent-1');
    assert.equal(next.sharedFavorites[key], entry);
    assert.deepEqual(next.favorites, data.favorites);
    assert.equal(pendingFavorites(next).length, 1);
});

test('pending intents under an old consent generation are not deliverable', () => {
    const data = sharedData();
    const { data: queued } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        'consent-old',
        'tv-1'
    );
    assert.equal(pendingFavorites(queued).length, 0);
    const reconsented = { ...queued, favoritesConsent: 'consent-old' };
    assert.equal(pendingFavorites(reconsented).length, 1);
});

test('applied receipts drain the outbox and commit base state', () => {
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
    const key = favoriteAddressKey(address);
    const head = queued.sharedFavorites[key].record.pending[0];
    const { data: committed, delivered } = commitFavoriteResult(
        queued,
        key,
        head.operation.operationId,
        {
            status: 'applied',
            state: {
                revision: 1,
                member: true,
                snapshot: { title: 'Synthetic Channel' },
            },
        }
    );
    assert.equal(delivered, true);
    const record = committed.sharedFavorites[key].record;
    assert.equal(record.pending.length, 0);
    assert.deepEqual(record.base, record.state);
    assert.equal(record.state.member, true);
});

test('conflicts pause until an explicit choice, which uses a fresh receipt', () => {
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
    const key = favoriteAddressKey(address);
    const id =
        queued.sharedFavorites[key].record.pending[0].operation.operationId;
    const conflict = commitFavoriteResult(queued, key, id, {
        status: 'conflict',
        state: { revision: 3, member: false },
    }).data;
    assert.equal(pendingFavorites(conflict).length, 0);
    assert.equal(conflict.sharedFavorites[key].record.state.member, true);
    const server = resolveFavoriteConflict(conflict, key, false);
    assert.equal(server.sharedFavorites[key].record.state.member, false);
    assert.equal(server.sharedFavorites[key].record.pending.length, 0);
    const local = resolveFavoriteConflict(conflict, key, true);
    const op = local.sharedFavorites[key].record.pending[0].operation;
    assert.notEqual(op.operationId, id);
    assert.equal(op.expectedRevision, 3);
    assert.equal(op.member, true);
});

test('a conflict matching the intent is adopted instead of retried', () => {
    const data = sharedData();
    const { data: queued } = queueFavorite(
        data,
        source,
        liveItem,
        false,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    );
    const key = favoriteAddressKey(address);
    const head = queued.sharedFavorites[key].record.pending[0];
    const { data: committed, delivered } = commitFavoriteResult(
        queued,
        key,
        head.operation.operationId,
        { status: 'conflict', state: { revision: 5, member: false } }
    );
    assert.equal(delivered, true);
    assert.equal(committed.sharedFavorites[key].record.pending.length, 0);
});

test('mergeFavoriteSource creates member rows with resolved items and keeps pending bases', async () => {
    const data = sharedData();
    const entries = [
        {
            address,
            state: {
                revision: 7,
                member: true,
                snapshot: { title: 'Synthetic Channel' },
            },
        },
    ];
    const media = await resolveFavoriteEntries(source, entries);
    const merged = mergeFavoriteSource(data, source, context, entries, media);
    const row = merged.sharedFavorites[favoriteAddressKey(address)];
    assert.equal(row.record.state.member, true);
    assert.equal(row.record.base.revision, 7);
    assert.equal(row.media?.id, liveItem.id);
    assert.equal(row.media?.sourceId, 'tv-src-1');
    assert.equal(sharedFavoriteMedia(merged).length, 1);
    assert.equal(isSharedFavorite(merged, liveItem), true);
    // Refreshing the same revision twice does not duplicate or regress.
    const again = mergeFavoriteSource(merged, source, context, entries, media);
    assert.equal(Object.keys(again.sharedFavorites).length, 1);
});

test('mergeFavoriteSource rejects foreign scope and mismatched context', async () => {
    const data = sharedData();
    const foreign = [
        {
            address: { ...address, instanceId: 'other-instance' },
            state: { revision: 1, member: true },
        },
    ];
    await assert.rejects(
        resolveFavoriteEntries(source, foreign).then((media) =>
            mergeFavoriteSource(data, source, context, foreign, media)
        )
    );
    const wrongIncarnation = [
        {
            address: { ...address, sourceIncarnation: 'inc-2' },
            state: { revision: 1, member: true },
        },
    ];
    await assert.rejects(
        resolveFavoriteEntries(source, wrongIncarnation).then((media) =>
            mergeFavoriteSource(data, source, context, wrongIncarnation, media)
        )
    );
});

test('mergeFavoriteSource reverts undeliverable intents instead of keeping phantom rows', async () => {
    const data = sharedData();
    const { data: queued } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        'consent-old',
        'tv-1'
    );
    const key = favoriteAddressKey(address);
    assert.equal(queued.sharedFavorites[key].record.state.member, true);
    const merged = mergeFavoriteSource(queued, source, context, [], new Map());
    const row = merged.sharedFavorites[key].record;
    assert.equal(row.pending.length, 0);
    assert.equal(row.state.member, false);
    assert.equal(sharedFavoriteMedia(merged).length, 0);
});

test('mergeFavoriteSource keeps live intents deliverable behind dead heads', async () => {
    const data = sharedData();
    const { data: dead } = queueFavorite(
        data,
        source,
        liveItem,
        true,
        context,
        address.content,
        'consent-old',
        'tv-1'
    );
    const { data: queued } = queueFavorite(
        dead,
        source,
        liveItem,
        false,
        context,
        address.content,
        'consent-1',
        'tv-1'
    );
    const key = favoriteAddressKey(address);
    assert.equal(queued.sharedFavorites[key].record.pending.length, 2);
    const merged = mergeFavoriteSource(queued, source, context, [], new Map());
    const row = merged.sharedFavorites[key].record;
    assert.equal(row.pending.length, 1);
    assert.equal(row.pending[0].consentGeneration, 'consent-1');
    assert.equal(pendingFavorites(merged).length, 1);
});

test('serverMemberKeys dedupes only member entries by reference', () => {
    const keys = serverMemberKeys([
        { address, state: { revision: 1, member: true } },
        {
            address: {
                ...address,
                content: { provider: 'xtream', kind: 'movie', id: '7' },
            },
            state: { revision: 1, member: false },
        },
    ]);
    assert.equal(keys.size, 1);
    assert(
        keys.has(JSON.stringify({ provider: 'xtream', kind: 'live', id: '42' }))
    );
});

test('an import cannot overwrite a shared removal queued while its server read was pending', async () => {
    const initial = sharedData({ favorites: [liveItem] });
    let data = queueFavorite(
        initial,
        source,
        liveItem,
        true,
        context,
        address.content,
        initial.favoritesConsent,
        initial.favoritesDeviceId
    ).data;
    const start = data;
    const count = await importLocalFavorites(
        start,
        () => data,
        async (change) => {
            data = change(data);
        },
        async () => {
            data = queueFavorite(
                data,
                source,
                liveItem,
                false,
                context,
                address.content,
                data.favoritesConsent,
                data.favoritesDeviceId
            ).data;
            return { context, entries: [] };
        }
    );
    const record = data.sharedFavorites[favoriteAddressKey(address)].record;
    assert.equal(count, 0);
    assert.equal(record.state.member, false);
    assert.deepEqual(
        record.pending.map((intent) => intent.operation.member),
        [true, false]
    );
});

test('an import cannot recreate a local favorite removed during the server read', async () => {
    let data = sharedData({ favorites: [liveItem] });
    const count = await importLocalFavorites(
        data,
        () => data,
        async (change) => {
            data = change(data);
        },
        async () => {
            data = { ...data, favorites: [] };
            return { context, entries: [] };
        }
    );
    assert.equal(count, 0);
    assert.deepEqual(data.sharedFavorites, {});
});

test('explicit re-import queues an undelivered addition after new consent', async () => {
    let data = sharedData({ favorites: [liveItem] });
    const upload = () =>
        importLocalFavorites(
            data,
            () => data,
            async (change) => {
                data = change(data);
            },
            async () => ({ context, entries: [] })
        );
    assert.equal(await upload(), 1);
    assert.equal(pendingFavorites(data).length, 1);
    data = {
        ...data,
        favoritesMode: 'local',
        favoritesConsent: '',
        sharedFavorites: clearFavoriteIntents(data),
    };
    data = {
        ...data,
        favoritesMode: 'shared',
        favoritesConsent: 'consent-2',
        sharedFavorites: clearFavoriteIntents(data),
    };
    assert.equal(await upload(), 1);
    assert.equal(pendingFavorites(data).length, 1);
});
