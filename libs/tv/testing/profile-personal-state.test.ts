import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserDataStorage, favoriteContextKey } from '@iptvnator/tv/data-access';
import { initialData, type ProfilePersonalState } from '@iptvnator/tv/util';
import {
    profileScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import {
    favoriteAddressKey,
    type FavoriteAddress,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { fakeIndexedDb } from './fake-idb';
import { settle } from './catalog-fixtures';
import { liveItem, address, context, sharedData } from './favorites-fixture';

const id = '11111111-2222-4333-8444-555555555555';
const otherId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const first: ServerProfile = {
    id,
    scope: profileScope(id),
    name: 'Robin',
    colour: '#123456',
    hasPin: false,
    kids: false,
    sortOrder: 1,
};
const second: ServerProfile = {
    ...first,
    id: otherId,
    name: 'Taylor',
    scope: profileScope(otherId),
};
const library = {
    url: 'https://library.test/api',
    token: 'synthetic-token',
    instanceId: 'inst-1',
};
const progress = { item: liveItem, seconds: 12, duration: 50, updated: 1 };
const scopedAddress: FavoriteAddress = { ...address, scope: first.scope };

function populated(
    state: ProfilePersonalState,
    label: string
): ProfilePersonalState {
    const item = { ...liveItem, title: label };
    return {
        ...state,
        favorites: [item],
        history: [{ ...progress, item }],
        positions: { [item.id]: { ...progress, item } },
    };
}

function withOutbox(state: ProfilePersonalState): ProfilePersonalState {
    return {
        ...state,
        favoritesMode: 'shared',
        favoritesConsent: 'profile-consent',
        sharedFavoriteContexts: {
            [favoriteContextKey(library.instanceId, context.sourceId)]: context,
        },
        sharedFavorites: {
            [favoriteAddressKey(scopedAddress)]: {
                address: scopedAddress,
                record: {
                    base: { revision: 0, member: false },
                    state: { revision: 1, member: true },
                    pending: [
                        {
                            address: scopedAddress,
                            consentGeneration: 'profile-consent',
                            operation: {
                                operationId: 'op-1',
                                deviceId: 'tv-1',
                                expectedRevision: 0,
                                member: true,
                            },
                        },
                    ],
                },
                media: liveItem,
            },
        },
    };
}

test('legacy Default remains byte-for-byte in its historical record; new named scope starts empty', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    const legacy = {
        ...sharedData(),
        favorites: [liveItem],
        history: [progress],
    };
    // Historical v1 records may omit positions (the existing hydration migrates it).
    const historical: Partial<ReturnType<typeof initialData>> = { ...legacy };
    delete historical.positions;
    await store.write(initialData());
    const defaultRecord = { version: 1, data: historical };
    db.records('state').set(JSON.stringify('user'), {
        key: 'user',
        value: defaultRecord,
    });
    const before = structuredClone(defaultRecord);
    const named = await store.readProfileState(library, first);
    assert.deepEqual(named.favorites, []);
    assert.deepEqual(named.history, []);
    assert.deepEqual(named.positions, {});
    assert.equal(named.favoritesMode, 'local');
    assert.equal(named.favoritesConsent, '');
    assert.deepEqual(named.sharedFavorites, {});
    assert.deepEqual(named.sharedFavoriteContexts, {});
    assert.equal(
        db.keys('state').length,
        1,
        'empty read does not migrate or write'
    );
    await store.updateProfileState(library, first, (state) =>
        populated(state, 'Named favorite')
    );
    assert.deepEqual(
        db.records('state').get(JSON.stringify('user'))?.value,
        before
    );
    assert.deepEqual((await store.read()).favorites, [liveItem]);
    assert.equal((await store.read()).positions[liveItem.id].seconds, 12);
    assert.equal(
        (await store.readProfileState(library, first)).favorites[0].title,
        'Named favorite'
    );
    assert.equal(db.keys('state').length, 2);
    assert.ok(
        db.keys('state').every((key) => !String(key).includes(library.token))
    );
});

test('same media ID and UUID stay independent across profile, library instance and exact URL', async (t) => {
    fakeIndexedDb(t);
    const store = new UserDataStorage();
    const otherInstance = { ...library, instanceId: 'inst-2' };
    const otherUrl = { ...library, url: 'https://library.test/other-api' };
    for (const [connection, profile, label] of [
        [library, first, 'A'],
        [library, second, 'B'],
        [otherInstance, first, 'C'],
        [otherUrl, first, 'D'],
    ] as const) {
        assert.deepEqual(
            (await store.readProfileState(connection, profile)).favorites,
            []
        );
        await store.updateProfileState(connection, profile, (state) =>
            populated(state, label)
        );
    }
    store.close();
    const reopened = new UserDataStorage();
    const rotated = { ...library, token: 'rotated-synthetic-token' };
    for (const [connection, profile, label] of [
        [rotated, first, 'A'],
        [library, second, 'B'],
        [otherInstance, first, 'C'],
        [otherUrl, first, 'D'],
    ] as const) {
        const restored = await reopened.readProfileState(connection, profile);
        assert.equal(restored.favorites[0].title, label);
        assert.equal(restored.history[0].item.title, label);
        assert.equal(restored.positions[liveItem.id].item.title, label);
    }
});

test('projection, consent and outbox commit together; no unscoped or foreign rows accepted', async (t) => {
    fakeIndexedDb(t);
    const store = new UserDataStorage();
    const saved = await store.updateProfileState(library, first, (state) =>
        withOutbox(populated(state, 'Favorite'))
    );
    assert.deepEqual(await store.readProfileState(library, first), saved);
    const row = Object.values(saved.sharedFavorites)[0];
    const crossScope = {
        ...row,
        address: { ...row.address, scope: 'shared' as const },
    };
    const wrongInstance = {
        ...row,
        address: { ...row.address, instanceId: 'inst-2' },
    };
    for (const bad of [
        { ...saved, favoritesConsent: 'changed-without-revoking-intents' },
        { ...saved, positions: { 'foreign-media-key': progress } },
        sharedData(),
        {
            ...saved,
            sharedFavorites: {
                [favoriteAddressKey(crossScope.address)]: crossScope,
            },
        },
        {
            ...saved,
            sharedFavorites: {
                [favoriteAddressKey(wrongInstance.address)]: wrongInstance,
            },
        },
        {
            ...saved,
            sharedFavorites: {
                [favoriteAddressKey(row.address)]: {
                    ...row,
                    record: {
                        ...row.record,
                        pending: [
                            {
                                ...row.record.pending[0],
                                address: {
                                    ...row.address,
                                    scope: second.scope,
                                },
                            },
                        ],
                    },
                },
            },
        },
        {
            ...saved,
            sharedFavoriteContexts: {
                [favoriteContextKey('other-instance', context.sourceId)]:
                    context,
            },
        },
    ]) {
        await assert.rejects(
            store.updateProfileState(library, first, () => bad)
        );
        assert.deepEqual(await store.readProfileState(library, first), saved);
    }
    assert.deepEqual(
        (await store.readProfileState(library, second)).sharedFavorites,
        {}
    );
});

test('failed put/commit rolls back all profile data and a later retry reads the saved state', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage(async () => false);
    const saved = await store.updateProfileState(library, first, (state) =>
        withOutbox(populated(state, 'Original'))
    );
    db.hold = (transaction) => transaction.mode === 'readwrite';
    const saving = store.updateProfileState(library, first, (state) =>
        populated(state, 'Changed')
    );
    const failed = assert.rejects(saving);
    for (let i = 0; i < 200 && !db.held.length; i++) await settle();
    assert.equal(db.held.length, 1);
    db.release(new DOMException('Synthetic disk error', 'UnknownError'));
    await failed;
    assert.deepEqual(await store.readProfileState(library, first), saved);
    db.hold = undefined;
    const retry = await store.updateProfileState(library, first, (state) => {
        assert.equal(state.favorites[0].title, 'Original');
        return populated(state, 'Changed');
    });
    assert.deepEqual(await store.readProfileState(library, first), retry);
    assert.equal(retry.favorites[0].title, 'Changed');
});

test('malformed profile, kids, Default, and disconnected library fail before reading/writing', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    const invalid = [
        { ...first, kids: true },
        { ...first, id: 'default', scope: 'shared' as const },
        { ...first, scope: second.scope },
    ];
    for (const profile of invalid) {
        await assert.rejects(store.readProfileState(library, profile));
        await assert.rejects(
            store.updateProfileState(library, profile, (state) => state)
        );
    }
    await assert.rejects(
        store.readProfileState({ ...library, instanceId: '' }, first)
    );
    for (const url of [
        'https://synthetic-user:synthetic-password@library.test/api',
        'https://library.test/api?token=synthetic-token',
        'https://library.test/api#synthetic-token',
    ]) {
        await assert.rejects(
            store.readProfileState({ ...library, url }, first)
        );
        await assert.rejects(
            store.updateProfileState(
                { ...library, url },
                first,
                (state) => state
            )
        );
    }
    assert.equal(db.names().length, 0);
});

test('corrupt saved profile cannot fall back to empty or be overwritten', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    await store.updateProfileState(library, first, (state) =>
        populated(state, 'Original')
    );
    const [key] = db.keys('state');
    const record = db.records('state').get(JSON.stringify(key));
    assert.ok(record);
    const corrupt = { ...record, value: { version: 999, data: {} } };
    db.records('state').set(JSON.stringify(key), corrupt);
    await assert.rejects(store.readProfileState(library, first));
    let called = false;
    await assert.rejects(
        store.updateProfileState(library, first, (state) => {
            called = true;
            return state;
        })
    );
    assert.equal(called, false);
    assert.deepEqual(db.records('state').get(JSON.stringify(key)), corrupt);
    assert.deepEqual(
        (await store.readProfileState(library, second)).favorites,
        []
    );
});

test('quota abort retries one atomic update; synchronous refusal never evicts catalogs', async (t) => {
    const db = fakeIndexedDb(t);
    let freed = 0;
    let changes = 0;
    const store = new UserDataStorage(async () => {
        freed++;
        return true;
    });
    await store.updateProfileState(library, first, (state) =>
        populated(state, 'Original')
    );
    db.hold = (transaction) => transaction.mode === 'readwrite' && !freed;
    const saving = store.updateProfileState(library, first, (state) => {
        changes++;
        assert.equal(state.favorites[0].title, 'Original');
        return populated(state, 'Retried');
    });
    for (let i = 0; i < 200 && !db.held.length; i++) await settle();
    assert.equal(db.held.length, 1);
    db.release(new DOMException('Disk is full', 'QuotaExceededError'));
    assert.equal((await saving).favorites[0].title, 'Retried');
    assert.equal(freed, 1);
    assert.equal(changes, 2);
    db.throwOnPut = new DOMException('Refused', 'QuotaExceededError');
    await assert.rejects(
        store.updateProfileState(library, first, (state) =>
            populated(state, 'Failed')
        )
    );
    assert.equal(freed, 1);
    assert.equal(
        (await store.readProfileState(library, first)).favorites[0].title,
        'Retried'
    );
});

test('failed reads and a transplanted foreign record never use Default or rewrite named state', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    await store.updateProfileState(library, first, (state) =>
        populated(state, 'First')
    );
    await store.updateProfileState(library, second, (state) =>
        populated(state, 'Second')
    );
    const keys = db.keys('state');
    const firstRecord = db.records('state').get(JSON.stringify(keys[0]));
    const secondRecord = db.records('state').get(JSON.stringify(keys[1]));
    assert.ok(firstRecord && secondRecord);
    db.failRequest = (operation) => operation === 'get';
    await assert.rejects(store.readProfileState(library, first));
    let changed = false;
    await assert.rejects(
        store.updateProfileState(library, first, (state) => {
            changed = true;
            return state;
        })
    );
    assert.equal(changed, false);
    db.failRequest = undefined;
    db.records('state').set(JSON.stringify(keys[1]), {
        ...secondRecord,
        value: firstRecord.value,
    });
    await assert.rejects(store.readProfileState(library, second));
    await assert.rejects(
        store.updateProfileState(library, second, (state) => state)
    );
    assert.equal(
        (await store.readProfileState(library, first)).favorites[0].title,
        'First'
    );
});
