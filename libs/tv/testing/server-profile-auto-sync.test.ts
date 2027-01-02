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
const capabilities = [
    'profiles-v1',
    'favorites-v1',
    'activity-v1',
    'history-v1',
];

function readOnly(scope: string) {
    return {
        url: library.url,
        instanceId: library.instanceId,
        scope,
        generation: 'synthetic-read-only',
    };
}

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
        await repo.confirmDefaultSync(data.library, signal(), true);
    return { storage, repo };
}

test('a first device grant preserves legacy read-only preferences on Default and a named profile', async (t) => {
    server(t, undefined, capabilities);
    const { repo, storage } = await setup(t, {
        ...synced(),
        activityReadConsent: readOnly('shared'),
        historyReadConsent: readOnly('shared'),
    });
    const verify = (scope: string) => {
        assert.equal(repo.data.activityReadConsent?.scope, scope);
        assert.equal(repo.data.historyReadConsent?.scope, scope);
        assert.equal(repo.data.activityReadConsent?.mode, undefined);
        assert.equal(repo.data.historyReadConsent?.mode, undefined);
        assert.equal(repo.data.favoritesMode, 'shared');
    };
    verify('shared');
    await storage.updateProfileState(library, b, (data) => ({
        ...data,
        activityReadConsent: readOnly(b.scope),
        historyReadConsent: readOnly(b.scope),
    }));
    await repo.activateProfile(bId, '', signal(), () => undefined);
    verify(b.scope);
});

test('switching off a manual read before the first device grant keeps it local', async (t) => {
    const { repo } = await setup(t, {
        ...local(),
        activityReadConsent: readOnly('shared'),
    });
    await repo.update((data) => ({ ...data, activityReadConsent: undefined }));
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(library, 'all', true),
    }));
    assert.equal(repo.data.activityReadConsent, undefined);
    assert.equal(historyWriteEnabled(repo.data), true);
});

test('a confirmed PIN cannot restore a previous grant after a capability disappears', async (t) => {
    const advertised = [...capabilities];
    server(
        t,
        async () => {
            advertised.splice(advertised.indexOf('history-v1'), 1);
            return Response.json({ unlocked: true });
        },
        advertised
    );
    const { repo } = await setup(t, synced());
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    assert.equal(repo.data.library?.profileSync?.verified, false);
    assert.equal(repo.data.favoritesMode, 'local');
    assert.equal(repo.data.activityReadConsent, undefined);
    assert.equal(repo.data.historyReadConsent, undefined);
});

test('a repeated deliberate device opt-out retires later manual sharing', async (t) => {
    const first = chooseProfileSync(library, 'local');
    const { repo } = await setup(t, { ...local(), library: first });
    await repo.update((data) => ({
        ...data,
        favoritesMode: 'shared',
        favoritesConsent: 'synthetic-favorites',
    }));
    assert.equal(repo.data.favoritesMode, 'shared');
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'local', false, true),
    }));
    assert.equal(repo.data.favoritesMode, 'local');
    assert.notEqual(
        repo.data.library?.profileSync?.generation,
        first.profileSync?.generation
    );
});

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
    server(t, async () => Response.json({ unlocked }), capabilities);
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
    await repo.returnToDefault(
        () => undefined,
        () => undefined,
        async () => true
    );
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
    await repo.confirmDefaultSync(requiredLibrary(repo.data), signal(), true);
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
    await repo.confirmDefaultSync(requiredLibrary(repo.data), signal(), true);
    assert.equal(repo.data.favoritesMode, 'shared');
});
test('active named profile capability revoke is fenced and does not rewrite inactive Default', async (t) => {
    server(t, undefined, capabilities);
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

test('revoking sync retires prefetch and requires a separate fresh choice on reactivation', async (t) => {
    const { storage, repo } = await setup(t, synced());
    const toggle = (enabled: boolean) =>
        repo.update((data) => ({
            ...data,
            library: chooseResumePrefetch(requiredLibrary(data), enabled),
        }));
    await toggle(true);
    const first = validResumePrefetchGrant(repo.data.library);
    assert.ok(first);
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'local', false, true),
    }));
    assert.equal(
        validResumePrefetchGrant((await storage.read()).library),
        undefined
    );
    await repo.update((data) => ({
        ...data,
        library: chooseProfileSync(requiredLibrary(data), 'all', true),
    }));
    assert.equal(
        validResumePrefetchGrant((await storage.read()).library),
        undefined
    );
    await toggle(true);
    const active = validResumePrefetchGrant((await storage.read()).library);
    assert.ok(active);
    assert.notEqual(active.generation, first.generation);
    assert.notEqual(active.grantGeneration, first.grantGeneration);
    await toggle(false);
    assert.equal(validResumePrefetchGrant(repo.data.library), undefined);
    assert.equal((await storage.read()).library?.resumePrefetchDisabled, true);
});

test('only Default can change the device startup preference, preserving personal state', async (t) => {
    server(t, undefined, capabilities);
    const { storage, repo } = await setup(t, synced());
    const defaults = await storage.read();
    assert.equal(validResumePrefetchGrant(defaults.library), undefined);
    await repo.update((data) => ({
        ...data,
        library: chooseResumePrefetch(requiredLibrary(data), true),
    }));
    const enabled = await storage.read();
    assert.ok(validResumePrefetchGrant(enabled.library));
    assert.deepEqual({ ...enabled, library: defaults.library }, defaults);
    await repo.activateProfile(bId, '', signal(), () => undefined);
    const selected = await storage.readProfileState(library, b);
    await assert.rejects(
        repo.update((data) => ({
            ...data,
            library: chooseResumePrefetch(requiredLibrary(data), false),
        })),
        /Return to Default/
    );
    assert.deepEqual(await storage.read(), enabled);
    assert.deepEqual(await storage.readProfileState(library, b), selected);
});
