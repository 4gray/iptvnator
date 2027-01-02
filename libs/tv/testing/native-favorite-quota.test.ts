import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFavoriteRefresh } from '@iptvnator/tv/feature/shared-favorite-sync-runner';
import {
    favoriteItems,
    pendingFavorites,
    queueFavorite,
    type ServerFavorites,
} from '@iptvnator/tv/data-access';
import { favoriteAddressKey } from '@iptvnator/shared/interfaces/favorites-sync';
import type { UserData } from '@iptvnator/tv/util';
import { runtime } from './native-favorite-view-fixture';
import { address, context, liveItem, source } from './favorites-fixture';
const key = favoriteAddressKey(address);
test('quota after startup keeps a lost receipt pending while showing other verified favorites', async () => {
    const first = runtime();
    await first.view.update(
        (data) =>
            queueFavorite(
                data,
                source,
                liveItem,
                true,
                context,
                address.content,
                data.favoritesConsent,
                data.favoritesDeviceId
            ).data
    );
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
