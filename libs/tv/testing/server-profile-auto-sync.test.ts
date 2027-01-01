import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UserDataRepository,
    UserDataStorage,
    chooseProfileSync,
    chooseResumePrefetch,
    validResumePrefetchGrant,
    validProfileSyncGrant,
    applyProfileSync,
    ensureProfileSyncDevices,
    sameVerifiedSyncConnection,
    activityWriteEnabled,
    historyWriteEnabled,
} from '@iptvnator/tv/data-access';
import { initialData, type UserData } from '@iptvnator/tv/util';
import { fakeIndexedDb } from './fake-idb';
import {
    a,
    aId,
    b,
    bId,
    media,
    server,
    signal,
} from './profile-runtime-fixture';
import { source } from './favorites-fixture';

const library = {
    url: 'http://library.example/api',
    instanceId: 'inst-1',
    token: 'paired-device-owner-a',
    lastSync: 0,
    originals: {},
};
const local = (): UserData => ({
    ...initialData(),
    library,
    sources: [source],
    favorites: [media('Local favorite')],
});
function requiredLibrary(data: UserData) {
    assert.ok(data.library);
    return data.library;
}
const synced = () => ({
    ...local(),
    library: chooseProfileSync(library, 'all', true),
});

async function setup(
    t: Parameters<typeof fakeIndexedDb>[0],
    data: UserData,
    serverClient = true
) {
    fakeIndexedDb(t);
    const storage = new UserDataStorage();
    await storage.write(data);
    const repo = new UserDataRepository(storage, () => undefined, serverClient);
    await repo.load();
    if (serverClient && data.library)
        await repo.confirmDefaultSync(data.library, signal());
    return { storage, repo };
}

test('fresh verified paired server mode syncs Default but never uploads local items or initializes inactive named profiles', async (t) => {
    server(t);
    const { storage, repo } = await setup(t, synced());
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.equal(activityWriteEnabled(repo.data), true);
    assert.equal(historyWriteEnabled(repo.data), true);
    assert.equal(repo.data.favorites[0].title, 'Local favorite');
    assert.deepEqual(repo.data.sharedFavorites, {});
    assert.deepEqual(repo.data.sharedFavoriteContexts, {});
    assert.equal(repo.data.activityReadConsent?.scope, 'shared');
    assert.equal(repo.data.historyReadConsent?.scope, 'shared');
    assert.equal(
        (await storage.readProfileState(library, a)).favoritesMode,
        'local'
    );
    assert.equal(
        (await storage.readProfileState(library, b)).activityReadConsent,
        undefined
    );
});

test('owner-authorized profiles get separate consent after selection; locked refusal never writes, and local opt-out survives reload/switch', async (t) => {
    let unlocked = false;
    server(t, async () => Response.json({ unlocked }));
    const { storage, repo } = await setup(t, synced());
    const defaultGeneration = repo.data.favoritesConsent;
    await assert.rejects(
        repo.activateProfile(aId, '1234', signal(), () => undefined)
    );
    assert.equal(
        (await storage.readProfileState(library, a)).favoritesMode,
        'local'
    );
    unlocked = true;
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    const aConsent = repo.data.favoritesConsent;
    assert.notEqual(aConsent, defaultGeneration);
    assert.equal(repo.data.activityReadConsent?.scope, a.scope);
    assert.equal(repo.data.historyReadConsent?.scope, a.scope);
    assert.equal(activityWriteEnabled(repo.data), true);
    assert.deepEqual(repo.data.favorites, []);
    await repo.update((data) => ({
        ...data,
        favoritesMode: 'local',
        favoritesConsent: '',
        activityReadConsent: undefined,
        historyReadConsent: undefined,
    }));
    assert.equal(repo.data.profileSyncPreferences?.favorites, 'local');
    assert.equal(repo.data.profileSyncPreferences?.activity, 'local');
    assert.equal(repo.data.profileSyncPreferences?.history, 'local');
    await repo.activateProfile(bId, '', signal(), () => undefined);
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.equal(repo.data.activityReadConsent?.scope, b.scope);
    assert.notEqual(repo.data.favoritesConsent, aConsent);
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(activityWriteEnabled(repo.data), false);
    assert.equal(historyWriteEnabled(repo.data), false);
    await repo.returnToDefault(() => undefined);
    assert.equal(repo.data.favoritesConsent, defaultGeneration);
    assert.equal(activityWriteEnabled(repo.data), true);
});

test('pending pairing has no sync consent until the same verified server advertises all capabilities; revoke retires old consent', async (t) => {
    const proposed = chooseProfileSync(library, 'all');
    const { repo } = await setup(t, { ...local(), library: proposed });
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', true),
    }));
    const generation = repo.data.favoritesConsent;
    assert.equal(activityWriteEnabled(repo.data), true);
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', false),
    }));
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    assert.equal(repo.data.favorites[0].title, 'Local favorite');
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', true),
    }));
    assert.notEqual(repo.data.favoritesConsent, generation);
});

test('credential owner or server identity change invalidates persisted grant and cannot reuse stale personal consent', async (t) => {
    const { repo } = await setup(t, synced());
    const before = repo.data;
    const different = {
        ...requiredLibrary(before),
        token: 'paired-device-owner-b',
    };
    assert.equal(sameVerifiedSyncConnection(before.library, different), false);
    assert.equal(validProfileSyncGrant(different), undefined);
    assert.equal(
        validProfileSyncGrant({
            ...requiredLibrary(before),
            instanceId: 'other-inst',
        }),
        undefined
    );
    assert.equal(
        validProfileSyncGrant({
            ...requiredLibrary(before),
            url: 'http://other.example/api',
        }),
        undefined
    );
    await repo.update((data) => ({ ...data, library: different }));
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', true),
    }));
    assert.equal(repo.data.favoritesMode, 'local');
    await repo.confirmDefaultSync(requiredLibrary(repo.data), signal());
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.notEqual(repo.data.favoritesConsent, before.favoritesConsent);
    assert.deepEqual(repo.data.sharedFavorites, {});
});

test('same owner refresh remains stable; explicit local profile preference is retained across an all/local/all owner choice', () => {
    const data = applyProfileSync(ensureProfileSyncDevices(synced()), 'shared');
    assert.equal(applyProfileSync(data, 'shared'), data);
    const opted = {
        ...data,
        favoritesMode: 'local' as const,
        favoritesConsent: '',
        profileSyncPreferences: {
            ...data.profileSyncPreferences,
            favorites: 'local' as const,
        },
    };
    const localGrant = chooseProfileSync(requiredLibrary(data), 'local');
    const revoked = applyProfileSync(
        { ...opted, library: localGrant },
        'shared'
    );
    assert.equal(revoked.activityReadConsent, undefined);
    const reEnabled = applyProfileSync(
        { ...revoked, library: chooseProfileSync(localGrant, 'all', true) },
        'shared'
    );
    assert.equal(reEnabled.favoritesMode, 'local');
    assert.equal(reEnabled.activityReadConsent?.mode, 'write');
});

test('explicit decline and standalone mode never auto-enable even with a server-client grant in local data', async (t) => {
    const { repo } = await setup(t, synced(), false);
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    const declined = applyProfileSync(
        ensureProfileSyncDevices({
            ...local(),
            library: chooseProfileSync(library, 'local'),
        }),
        'shared'
    );
    assert.equal(declined.favoritesMode, 'local');
    assert.equal(declined.historyReadConsent, undefined);
    assert.deepEqual(declined.favorites, local().favorites);
});

test('saved grant is not applied to Default before verified policy discovery or PIN selection', async (t) => {
    fakeIndexedDb(t);
    const storage = new UserDataStorage();
    await storage.write(synced());
    const repo = new UserDataRepository(storage, () => undefined, true);
    await repo.load();
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal((await storage.read()).activityReadConsent, undefined);
    await repo.confirmDefaultSync(requiredLibrary(repo.data), signal());
    assert.equal(repo.data.favoritesMode, 'shared');
});
test('active named profile capability revoke is fenced and does not rewrite inactive Default', async (t) => {
    server(t);
    const { repo, storage } = await setup(t, synced());
    const defaults = await storage.read();
    await repo.activateProfile(bId, '', signal(), () => undefined);
    const old = repo.data.favoritesConsent;
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', false),
    }));
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    assert.equal(
        (await storage.read()).favoritesConsent,
        defaults.favoritesConsent,
        'inactive Default personal data untouched'
    );
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', true),
    }));
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.notEqual(repo.data.favoritesConsent, old);
    assert.equal(repo.data.historyReadConsent?.scope, b.scope);
    assert.equal(
        (await storage.read()).favoritesConsent,
        defaults.favoritesConsent
    );
});

test('an authenticated named adult can enable and disable the device startup preference without changing personal state', async (t) => {
    server(t, async () => Response.json({ unlocked: true }));
    const { storage, repo } = await setup(t, synced());
    await repo.activateProfile(bId, '', signal(), () => undefined);
    const selected = await storage.readProfileState(library, b);
    const defaults = await storage.read();
    await repo.update((data) => ({
        ...data,
        library: chooseResumePrefetch(requiredLibrary(data), true),
    }));
    assert.ok(validResumePrefetchGrant((await storage.read()).library));
    assert.deepEqual(await storage.readProfileState(library, b), selected);
    await repo.update((data) => ({
        ...data,
        library: chooseResumePrefetch(requiredLibrary(data), false),
    }));
    assert.deepEqual(await storage.read(), {
        ...defaults,
        library: chooseResumePrefetch(requiredLibrary(defaults), false),
    });
    assert.deepEqual(await storage.readProfileState(library, b), selected);
});
