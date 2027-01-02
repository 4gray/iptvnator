import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
    UserDataRepository,
    UserDataStorage,
    activityWriteEnabled,
    applyProfileSync,
    chooseProfileSync,
    ensureProfileSyncDevices,
    historyWriteEnabled,
    pendingFavorites,
    queueFavorite,
    validProfileSyncGrant,
} from '@iptvnator/tv/data-access';
import { initialData, type UserData } from '@iptvnator/tv/util';
import { fakeIndexedDb } from './fake-idb';
import {
    address,
    context,
    liveItem,
    sharedData,
    source,
} from './favorites-fixture';
import { bId, server, signal } from './profile-runtime-fixture';

function savedDefault() {
    const data = sharedData({ favorites: [liveItem] });
    assert.ok(data.library);
    const owner = { ...data.library, token: 'synthetic-device' };
    const library = chooseProfileSync(owner, 'all', true);
    const synced = applyProfileSync(
        ensureProfileSyncDevices({ ...data, library }),
        'shared'
    );
    const { data: saved } = queueFavorite(
        { ...synced, sharedFavoriteContexts: data.sharedFavoriteContexts },
        source,
        liveItem,
        true,
        context,
        address.content,
        synced.favoritesConsent,
        synced.favoritesDeviceId
    );
    assert.equal(pendingFavorites(saved).length, 1);
    return { owner, library, saved };
}

async function open(t: TestContext, data: UserData) {
    fakeIndexedDb(t);
    const storage = new UserDataStorage();
    await storage.write(data);
    const repo = new UserDataRepository(storage, () => undefined, true);
    await repo.load();
    return { repo, storage };
}

function assertLocal(data: UserData) {
    assert.equal(data.favoritesMode, 'local');
    assert.equal(data.favoritesConsent, '');
    assert.deepEqual(data.sharedFavorites, {});
    assert.equal(data.activityReadConsent, undefined);
    assert.equal(data.historyReadConsent, undefined);
}

test('local edits before discovery preserve hidden Default consent and outbox until verified', async (t) => {
    const { library, saved } = savedDefault();
    const { repo, storage } = await open(t, saved);
    assertLocal(repo.data);
    const item = { item: liveItem, seconds: 15, duration: 90, updated: 2 };
    await repo.update((data) => ({ ...data, epg: !data.epg }));
    await repo.update((data) => ({
        ...data,
        library: { ...library, lastSync: 2 },
        favoriteScope: 'current',
        history: [item],
        positions: { [liveItem.id]: item },
    }));
    assertLocal(repo.data);
    const durable = await storage.read();
    assert.equal(durable.favoritesConsent, saved.favoritesConsent);
    assert.deepEqual(durable.sharedFavorites, saved.sharedFavorites);
    assert.deepEqual(
        durable.sharedFavoriteContexts,
        saved.sharedFavoriteContexts
    );
    assert.deepEqual(durable.activityReadConsent, saved.activityReadConsent);
    assert.deepEqual(durable.historyReadConsent, saved.historyReadConsent);
    assert.deepEqual(
        durable.profileSyncPreferences,
        saved.profileSyncPreferences
    );
    await repo.confirmDefaultSync(library, signal(), true);
    assert.equal(repo.data.favoritesConsent, saved.favoritesConsent);
    assert.equal(pendingFavorites(repo.data).length, 1);
    assert.equal(activityWriteEnabled(repo.data), true);
    assert.equal(historyWriteEnabled(repo.data), true);
    assert.equal(repo.data.epg, !saved.epg);
    assert.equal(repo.data.favoriteScope, 'current');
    assert.deepEqual(repo.data.history, [item]);
    assert.deepEqual(repo.data.positions[liveItem.id], item);
});

test('replacing the owner before discovery permanently discards dormant consent', async (t) => {
    const { library, saved } = savedDefault();
    const { repo, storage } = await open(t, saved);
    const other = chooseProfileSync(
        { ...library, token: 'synthetic-other-device' },
        'all',
        true
    );
    await repo.update((data) => ({ ...data, library: other }));
    assertLocal(await storage.read());
    await assert.rejects(repo.confirmDefaultSync(library, signal(), true));
    await repo.confirmDefaultSync(other, signal(), true);
    assert.notEqual(repo.data.favoritesConsent, saved.favoritesConsent);
    assert.equal(pendingFavorites(repo.data).length, 0);
    assert.deepEqual(repo.data.favorites, saved.favorites);
});

test('offline opt-out before Default discovery retires legacy manual consent immediately', async (t) => {
    const { owner, saved } = savedDefault();
    const { repo, storage } = await open(t, {
        ...saved,
        library: owner,
        profileSyncPreferences: undefined,
    });
    assert.equal(activityWriteEnabled(repo.data), true);
    assert.equal(historyWriteEnabled(repo.data), true);
    const local = chooseProfileSync(owner, 'local', false, true);
    await repo.update((data) => ({ ...data, library: local }));
    assertLocal(repo.data);
    assertLocal(await storage.read());
    await repo.confirmDefaultSync(owner, signal(), true);
    assertLocal(repo.data);
    assert.deepEqual(repo.data.favorites, saved.favorites);
});

test('missing capabilities on discovery suspend writes until a fresh verified library refresh', async (t) => {
    const { library, saved } = savedDefault();
    const { repo } = await open(t, saved);
    await repo.confirmDefaultSync(library, signal(), false);
    const pending = repo.data.library;
    assert.ok(pending);
    assert.equal(validProfileSyncGrant(pending)?.verified, false);
    assert.notEqual(
        pending.profileSync?.generation,
        library.profileSync?.generation
    );
    await repo.update((data) => ({ ...data, epg: !data.epg }));
    await repo.confirmDefaultSync(pending, signal(), true);
    assertLocal(repo.data);
    assert.deepEqual(repo.data.favorites, saved.favorites);
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(pending, 'all', true),
    }));
    assert.equal(historyWriteEnabled(repo.data), true);
    assert.notEqual(repo.data.favoritesConsent, saved.favoritesConsent);
    assert.equal(pendingFavorites(repo.data).length, 0);
});

test('returning to Default with missing capabilities cannot resume old writes', async (t) => {
    server(t, undefined, [
        'profiles-v1',
        'favorites-v1',
        'activity-v1',
        'history-v1',
    ]);
    const { saved } = savedDefault();
    const { repo } = await open(t, saved);
    await repo.activateProfile(bId, '', signal(), () => undefined);
    assert.equal(historyWriteEnabled(repo.data), true);
    await repo.returnToDefault(
        () => undefined,
        () => undefined,
        async () => false
    );
    assertLocal(repo.data);
    assert.equal(validProfileSyncGrant(repo.data.library)?.verified, false);
    assert.deepEqual(repo.data.favorites, saved.favorites);
});

test('cancellation during the Default consent write keeps later local edits fenced', async () => {
    const { library } = savedDefault();
    const controller = new AbortController();
    const repo = new UserDataRepository(
        {
            read: async () => ({ ...initialData(), library }),
            write: async (data) => {
                controller.abort();
                return data;
            },
        },
        () => undefined,
        true
    );
    await repo.load();
    await assert.rejects(
        repo.confirmDefaultSync(library, controller.signal, true)
    );
    await repo.update((data) => ({ ...data, epg: !data.epg }));
    assertLocal(repo.data);
});
