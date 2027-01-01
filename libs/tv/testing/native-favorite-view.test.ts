import { test } from 'node:test';
import { runSharedFavoriteSync } from '@iptvnator/tv/feature/shared-favorite-sync-runner';
import type { ServerFavorites } from '@iptvnator/tv/data-access';
import assert from 'node:assert/strict';
import {
    NativeFavoriteView,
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
function runtime(db = memory(), initial = sharedData()) {
    let current = initial;
    let owns = true;
    let changes = 0;
    const view = new NativeFavoriteView(
        db.reopen(),
        initial,
        () => current,
        () => owns,
        () => {
            changes++;
        }
    );
    return {
        db,
        view,
        get data() {
            return view.view(current);
        },
        get committed() {
            return current;
        },
        get changes() {
            return changes;
        },
        replace(value: UserData) {
            current = value;
        },
        retire() {
            owns = false;
        },
    };
}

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
