import { test } from 'node:test';
import {
    runFavoriteRefresh,
    runSharedFavoriteSync,
} from '@iptvnator/tv/feature/shared-favorite-sync-runner';
import type { ServerFavorites } from '@iptvnator/tv/data-access';
import assert from 'node:assert/strict';
import {
    commitFavoriteResult,
    mergeFavoriteSource,
    pendingFavorites,
    queueFavorite,
    resolveFavoriteConflict,
    favoriteItems,
} from '@iptvnator/tv/data-access';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';
import type { UserData } from '@iptvnator/tv/util';
import { memory } from './native-personal-outbox-fixture';
import { runtime } from './native-favorite-view-fixture';
import {
    address,
    context,
    liveItem,
    sharedData,
    source,
} from './favorites-fixture';

const key = favoriteAddressKey(address);
const hugeItem = {
    ...liveItem,
    raw: { large: 'PROVIDER_PAYLOAD'.repeat(100000) },
};
const queue = (data: UserData) =>
    queueFavorite(
        data,
        source,
        hugeItem,
        true,
        context,
        address.content,
        data.favoritesConsent,
        data.favoritesDeviceId
    ).data;
const applied = (data: UserData) =>
    commitFavoriteResult(
        data,
        key,
        data.sharedFavorites[key].record.pending[0].operation.operationId,
        {
            status: 'applied',
            state: {
                member: true,
                revision: 1,
                snapshot: { title: liveItem.title },
            },
        }
    ).data;

test('native remote mirror and huge raw provider media stay transient; one favorite persists only small pending receipt', async () => {
    const r = runtime();
    await r.view.ensure();
    const writes = r.db.writes;
    // Mirror is deliberately larger than the entire native outbox; it is not persisted.
    await r.view.update((data) =>
        mergeFavoriteSource(
            data,
            source,
            context,
            [
                {
                    address,
                    state: {
                        member: true,
                        revision: 1,
                        snapshot: { title: liveItem.title },
                    },
                },
            ],
            new Map([[key, hugeItem]])
        )
    );
    assert.equal(r.db.writes, writes);
    assert.equal(favoriteItems(r.data).length, 1);
    await r.view.update(queue);
    assert.equal(r.db.writes, writes + 1);
    assert.ok(r.db.raw && r.db.raw.length < 3000);
    assert.ok(!r.db.raw.includes('PROVIDER_PAYLOAD'));
    assert.equal(pendingFavorites(r.data).length, 1);
    assert.equal(Object.keys(r.committed.sharedFavorites).length, 0);
    await r.view.update(applied);
    assert.equal(pendingFavorites(r.data).length, 0);
    assert.equal(favoriteItems(r.data).length, 1);
    assert.equal(r.db.writes, writes + 2);
    assert.ok(!r.db.raw?.includes('operationId'));
});

test('quota failure keeps the last durable state and never claims an unsaved favorite', async () => {
    const r = runtime();
    await r.view.ensure();
    const raw = r.db.raw;
    r.db.fail(true);
    await assert.rejects(r.view.update(queue), { name: 'QuotaExceededError' });
    assert.equal(r.db.raw, raw);
    assert.equal(pendingFavorites(r.data).length, 0);
    assert.equal(favoriteItems(r.data).length, 0);
    assert.equal(Object.keys(r.committed.sharedFavorites).length, 0);
});

test('legacy pending ID migrates once, survives restart and never reappears after actual receipt', async () => {
    const old = queue(sharedData());
    const oldId =
        old.sharedFavorites[key].record.pending[0].operation.operationId;
    const r = runtime(memory(), old);
    await r.view.ensure();
    assert.equal(
        pendingFavorites(r.data)[0].entry.record.pending[0].operation
            .operationId,
        oldId
    );
    const second = runtime(r.db, old);
    await second.view.ensure();
    assert.equal(
        pendingFavorites(second.data)[0].entry.record.pending[0].operation
            .operationId,
        oldId
    );
    await second.view.update(applied);
    const reloaded = runtime(r.db, old);
    await reloaded.view.ensure();
    assert.equal(pendingFavorites(reloaded.data).length, 0);
    assert.equal(
        old.sharedFavorites[key].record.pending[0].operation.operationId,
        oldId
    );
});

test('conflict remains durable, chosen server receipt removes only that queue', async () => {
    const r = runtime();
    await r.view.update(queue);
    const head = pendingFavorites(r.data)[0].entry.record.pending[0];
    await r.view.update(
        (data) =>
            commitFavoriteResult(data, key, head.operation.operationId, {
                status: 'conflict',
                state: { member: false, revision: 4 },
            }).data
    );
    assert.equal(pendingFavorites(r.data).length, 0);
    const second = runtime(r.db);
    await second.view.ensure();
    assert.equal(second.data.sharedFavorites[key].record.conflict?.revision, 4);
    await second.view.update((d) => resolveFavoriteConflict(d, key, false));
    assert.equal(second.data.sharedFavorites[key].record.state.member, false);
    assert.ok(!r.db.raw?.includes('operationId'));
});

test('changed consent and retired view cannot deliver or overwrite previous intent', async () => {
    const r = runtime();
    await r.view.update(queue);
    const raw = r.db.raw;
    r.replace(sharedData({ favoritesConsent: 'different-consent' }));
    assert.equal(pendingFavorites(r.data).length, 0);
    await assert.rejects(r.view.update(applied));
    assert.equal(r.db.raw, raw);
    const other = runtime(
        r.db,
        sharedData({ favoritesConsent: 'different-consent' })
    );
    await other.view.ensure();
    assert.equal(pendingFavorites(other.data).length, 0);
    const again = runtime(r.db);
    await again.view.ensure();
    assert.equal(pendingFavorites(again.data).length, 1);
    again.retire();
    await assert.rejects(again.view.update(applied));
    assert.equal(pendingFavorites(again.data).length, 0);
});

test('native in-play delivery verifies only the pending source and sends exactly one receipt, no list or bulk save', async () => {
    const r = runtime();
    await r.view.update(queue);
    const receipt = pendingFavorites(r.data)[0].entry.record.pending[0];
    let applies = 0,
        contexts = 0;
    const server = {
        listAll: () => assert.fail('bulk list during playback'),
        apply: async (
            _address: unknown,
            operation: { operationId: string }
        ) => {
            applies++;
            assert.equal(operation.operationId, receipt.operation.operationId);
            return {
                status: 'applied',
                state: {
                    member: true,
                    revision: 1,
                    snapshot: { title: liveItem.title },
                },
            };
        },
    } as unknown as ServerFavorites;
    const options = {
        server,
        start: r.data,
        signal: new AbortController().signal,
        deliveryOnly: true,
        current: () => r.data,
        owns: () => true,
        contextFor: async (
            _server: ServerFavorites,
            _start: UserData,
            _source: typeof source,
            _signal: AbortSignal,
            fresh?: boolean
        ) => {
            contexts++;
            assert.equal(fresh, true);
            return context;
        },
        update: (change: (data: UserData) => UserData) => r.view.update(change),
    };
    assert.equal(await runSharedFavoriteSync(options), false);
    assert.equal(await runSharedFavoriteSync(options), false);
    assert.equal(applies, 1);
    assert.equal(contexts, 1);
    assert.equal(pendingFavorites(r.data).length, 0);
    assert.equal(favoriteItems(r.data).length, 1);
});

test('a full native outbox at startup must still show scoped server favorites without sending writes', async () => {
    const r = runtime(memory(), sharedData({ sharedFavoriteContexts: {} }));
    r.db.fail(true);
    let reads = 0;
    const server = {
        context: async () => context,
        listAll: async () => {
            reads++;
            return [
                {
                    address,
                    state: {
                        member: true,
                        revision: 1,
                        snapshot: { title: liveItem.title },
                    },
                },
            ];
        },
        apply: () => assert.fail('read-only mode must not send writes'),
    } as unknown as ServerFavorites;
    const outcome = await runFavoriteRefresh(
        {
            server,
            start: r.committed,
            signal: new AbortController().signal,
            deliveryOnly: false,
            current: () => r.data,
            owns: () => true,
            contextFor: async () => context,
            update: (change) => r.view.update(change),
        },
        r.view
    );
    assert.deepEqual(outcome, { failed: false, readOnly: true });
    assert.equal(reads, 1);
    assert.equal(favoriteItems(r.data).length, 1);
    assert.equal(r.db.writes, 0);
    assert.equal(r.db.raw, null);
});

test('read-only refresh preserves legacy intent ID, avoids writes in playback and retries after quota recovery', async () => {
    const old = queue(sharedData());
    const pendingId =
        pendingFavorites(old)[0].entry.record.pending[0].operation.operationId;
    const r = runtime(memory(), old);
    r.db.fail(true);
    let reads = 0,
        applies = 0;
    const server = {
        context: async () => context,
        listAll: async () => {
            reads++;
            return [{ address, state: { member: false, revision: 1 } }];
        },
        apply: async (
            _address: unknown,
            operation: { operationId: string }
        ) => {
            applies++;
            assert.equal(operation.operationId, pendingId);
            return {
                status: 'applied',
                state: {
                    member: true,
                    revision: 2,
                    snapshot: { title: liveItem.title },
                },
            };
        },
    } as unknown as ServerFavorites;
    const options = {
        server,
        start: old,
        signal: new AbortController().signal,
        deliveryOnly: false,
        current: () => r.data,
        owns: () => true,
        contextFor: async () => context,
        update: (change: (data: UserData) => UserData) => r.view.update(change),
    };
    assert.deepEqual(
        await runFavoriteRefresh({ ...options, deliveryOnly: true }, r.view),
        { failed: false, readOnly: true }
    );
    assert.equal(reads, 0);
    assert.deepEqual(await runFavoriteRefresh(options, r.view), {
        failed: false,
        readOnly: true,
    });
    assert.equal(applies, 0);
    assert.equal(
        pendingFavorites(r.data)[0].entry.record.pending[0].operation
            .operationId,
        pendingId
    );
    assert.equal(favoriteItems(r.data).length, 1);
    await assert.rejects(r.view.update(queue), { name: 'QuotaExceededError' });
    assert.equal(r.db.raw, null);
    r.db.fail(false);
    assert.deepEqual(await runFavoriteRefresh(options, r.view), {
        failed: false,
        readOnly: false,
    });
    assert.equal(applies, 1);
    assert.equal(pendingFavorites(r.data).length, 0);
    assert.equal(favoriteItems(r.data).length, 1);
});

test('quota after startup keeps a lost receipt pending while showing other verified favorites', async () => {
    const first = runtime();
    await first.view.update(queue);
    const raw = first.db.raw;
    const r = runtime(first.db);
    await r.view.ensure();
    const pending = r.data.sharedFavorites[key].record;
    r.db.fail(true);
    let applies = 0;
    const state = {
        member: true,
        revision: 1,
        snapshot: { title: liveItem.title },
    };
    const server = {
        listAll: async () => [
            { address, state },
            {
                address: {
                    ...address,
                    content: { provider: 'xtream', kind: 'live', id: '43' },
                },
                state: { ...state, snapshot: { title: 'Synthetic second' } },
            },
        ],
        apply: async (
            _address: unknown,
            operation: { operationId: string }
        ) => {
            applies++;
            assert.equal(
                operation.operationId,
                pending.pending[0].operation.operationId
            );
            return { status: 'applied', state };
        },
    } as unknown as ServerFavorites;
    const options = {
        server,
        start: r.data,
        signal: new AbortController().signal,
        deliveryOnly: false,
        current: () => r.data,
        owns: () => true,
        contextFor: async () => context,
        update: (change: (data: UserData) => UserData) => r.view.update(change),
    };
    assert.deepEqual(await runFavoriteRefresh(options, r.view), {
        failed: false,
        readOnly: true,
    });
    assert.equal(applies, 0);
    assert.equal(r.db.raw, raw);
    assert.deepEqual(r.data.sharedFavorites[key].record, pending);
    assert.equal(favoriteItems(r.data).length, 2);

    r.db.fail(false);
    assert.deepEqual(await runFavoriteRefresh(options, r.view), {
        failed: false,
        readOnly: false,
    });
    assert.equal(applies, 1);
    assert.equal(pendingFavorites(r.data).length, 0);
    assert.equal(favoriteItems(r.data).length, 2);
});

test('read-only refresh rejects a retired owner or unverified source without publishing', async () => {
    const r = runtime();
    r.db.fail(true);
    assert.equal(await r.view.prepareRead(), false);
    const rows = [
        {
            address,
            state: {
                member: true,
                revision: 1,
                snapshot: { title: liveItem.title },
            },
        },
    ];
    await assert.rejects(
        r.view.refreshVerified(
            source,
            { ...context, sourceId: 'other' },
            rows,
            new Map(),
            () => true
        )
    );
    await assert.rejects(
        r.view.refreshVerified(source, context, rows, new Map(), () => false)
    );
    assert.equal(favoriteItems(r.data).length, 0);
    r.replace(sharedData({ favoritesConsent: 'other' }));
    await assert.rejects(
        r.view.refreshVerified(source, context, rows, new Map(), () => true)
    );
    assert.equal(favoriteItems(r.data).length, 0);
    assert.equal(r.db.writes, 0);
});

test('unverified or corrupt private outbox is not a quota recovery', async () => {
    const db = memory();
    await db.store.setItem('unused', 'not-json');
    const r = runtime(db);
    await assert.rejects(r.view.prepareRead());
    assert.equal(r.data.sharedFavorites[key], undefined);
});
