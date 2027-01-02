import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    UserDataStorage,
    chooseProfileSync,
    chooseResumePrefetch,
    mergeServerProfileLibrary,
    validResumePrefetchGrant,
} from '@iptvnator/tv/data-access';
import { initialData, type LibrarySettings } from '@iptvnator/tv/util';
import {
    profileScope,
    type ServerProfile,
    type ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import { fakeIndexedDb } from './fake-idb';
import { rememberAuthenticatedPrefetchList } from '@iptvnator/tv/data-access';

const base: LibrarySettings = {
    url: 'https://library.test/api',
    token: 'synthetic',
    instanceId: 'instance',
    lastSync: 0,
    originals: {},
};
const enabled = chooseResumePrefetch(
    chooseResumePrefetch(chooseProfileSync(base, 'all', true), false),
    true
);
const grant = validResumePrefetchGrant(enabled)!;
const main: ServerProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Default',
    colour: '#123456',
    hasPin: false,
    kids: false,
    sortOrder: 0,
};
const name = (id: string, hasPin = false, kids = false): ServerProfile => ({
    id,
    scope: profileScope(id),
    name: 'Test adult',
    colour: '#123456',
    hasPin,
    kids,
    sortOrder: 1,
});
const allowed = name('11111111-2222-4333-8444-555555555555');
const pinned = name('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', true);
const child = name('77777777-8888-4999-aaaa-bbbbbbbbbbbb', false, true);
const optedOut = name('12345678-abcd-4abc-8abc-123456789abc');
const missing = name('87654321-dcba-4abc-8abc-987654321abc');
const list: ServerProfileList = {
    enabled: true,
    revision: 5,
    profiles: [main, allowed, pinned, child, optedOut, missing],
};
const consent = (profile: ServerProfile) => ({
    url: grant.url,
    instanceId: grant.instanceId,
    scope: profile.scope,
    generation: 'consent-' + profile.id,
});
const prefs = {
    appliedGeneration: grant.grantGeneration,
    activity: 'server' as const,
};
function read(
    store: UserDataStorage,
    library = enabled,
    profiles = list,
    signal = new AbortController().signal,
    owns = () => true
) {
    return store.readResumePrefetchEligibility(
        library,
        rememberAuthenticatedPrefetchList(profiles, library),
        signal,
        owns
    );
}

test('a verified all-profile grant alone never enables startup prefetch', () => {
    const verified = chooseProfileSync(base, 'all', true);
    assert.equal(validResumePrefetchGrant(verified), undefined);
    assert.ok(validResumePrefetchGrant(chooseResumePrefetch(verified, true)));
    assert.throws(() => chooseResumePrefetch(base, true));
    assert.throws(() =>
        chooseResumePrefetch(chooseProfileSync(base, 'all'), true)
    );
    assert.throws(() =>
        chooseResumePrefetch(chooseProfileSync(base, 'local'), true)
    );
    assert.equal(
        validResumePrefetchGrant(enabled)?.generation,
        grant.generation
    );
    assert.equal(
        validResumePrefetchGrant({ ...enabled, token: 'other' }),
        undefined
    );
    assert.equal(
        validResumePrefetchGrant({ ...enabled, instanceId: 'other' }),
        undefined
    );
    assert.equal(
        validResumePrefetchGrant(chooseProfileSync(enabled, 'all', false)),
        undefined
    );
    assert.equal(
        validResumePrefetchGrant(chooseProfileSync(enabled, 'local')),
        undefined
    );
    const revoked = chooseResumePrefetch(enabled, false);
    assert.equal(validResumePrefetchGrant(revoked), undefined);
    assert.notEqual(
        validResumePrefetchGrant(chooseResumePrefetch(revoked, true))
            ?.generation,
        grant.generation
    );
});

test('one readonly projection emits only valid consent metadata and never fetches pinned/kids keys nor writes', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    await store.write({
        ...initialData(),
        library: enabled,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(main),
    });
    await store.updateProfileState(enabled, allowed, (state) => ({
        ...state,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(allowed),
    }));
    await store.updateProfileState(enabled, pinned, (state) => ({
        ...state,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(pinned),
    }));
    await store.updateProfileState(enabled, optedOut, (state) => ({
        ...state,
        profileSyncPreferences: { ...prefs, activity: 'local' },
        activityReadConsent: consent(optedOut),
    }));
    const before = structuredClone([...db.records('state').values()]);
    const keys: unknown[] = [];
    db.holdRequest = (operation, key) => {
        if (operation === 'get') keys.push(key);
        return false;
    };
    const rows = await read(store);
    assert.deepEqual(
        rows.map((r) => r.profileId),
        [main.id, allowed.id]
    );
    assert.equal(rows[1]?.consentGeneration, consent(allowed).generation);
    assert.equal(rows[1]?.profilesRevision, 5);
    assert.equal(rows[1]?.prefetchGeneration, grant.generation);
    assert.deepEqual(
        Object.keys(rows[1]!).sort(),
        [
            'profileId',
            'profilesRevision',
            'scope',
            'instanceId',
            'consentGeneration',
            'grantGeneration',
            'prefetchGeneration',
            'libraryUrl',
            'ownerBinding',
        ].sort()
    );
    assert.equal(
        keys.some(
            (k) =>
                typeof k === 'string' &&
                (k.includes(pinned.id) || k.includes(child.id))
        ),
        false
    );
    assert.equal(db.transactions.at(-1)?.mode, 'readonly');
    assert.equal(
        db.transactions.at(-1)?.operations.every((op) => op === 'get'),
        true
    );
    assert.deepEqual([...db.records('state').values()], before);
    assert.deepEqual(
        await read(store, chooseResumePrefetch(enabled, false)),
        []
    );
    assert.deepEqual(
        await read(store, enabled, { ...list, enabled: false }),
        []
    );
    const abort = new AbortController();
    abort.abort();
    assert.deepEqual(await read(store, enabled, list, abort.signal), []);
    assert.deepEqual(
        await read(
            store,
            enabled,
            list,
            new AbortController().signal,
            () => false
        ),
        []
    );
    // Current memory can still hold old opt-in but durable revocation wins.
    await store.write({
        ...initialData(),
        library: chooseResumePrefetch(enabled, false),
    });
    keys.length = 0;
    assert.deepEqual(await read(store), []);
    assert.deepEqual(keys, ['user']);
});

test('malformed, stale and legacy grants cannot authorize a pre-selection read', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    await store.write({ ...initialData(), library: enabled });
    await store.updateProfileState(enabled, allowed, (state) => ({
        ...state,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(allowed),
    }));
    const saved = [...db.records('state').values()].find(
        ({ key }) => typeof key === 'string' && key.includes(allowed.id)
    )!;
    for (const malformed of [
        { ...(saved.value as object), version: 9 },
        { ...(saved.value as object), binding: 'wrong' },
        {
            ...(saved.value as object),
            data: {
                ...(saved.value as { data: object }).data,
                profileSyncPreferences: {
                    ...prefs,
                    appliedGeneration: 'stale',
                },
            },
        },
    ]) {
        db.records('state').set(JSON.stringify(saved.key), {
            key: saved.key,
            value: malformed,
        });
        assert.deepEqual(await read(store), []);
        assert.deepEqual(
            db.records('state').get(JSON.stringify(saved.key))?.value,
            malformed
        );
    }
    const legacy = { ...enabled };
    delete legacy.resumePrefetch;
    await store.write({
        ...initialData(),
        library: legacy,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(main),
    });
    assert.deepEqual(await read(store), []);
    const rolledBack = await store.read();
    assert.equal(
        rolledBack.library?.profileSync?.generation,
        grant.grantGeneration
    );
    assert.equal(validResumePrefetchGrant(rolledBack.library), undefined);
    const transactions = db.transactions.length;
    assert.deepEqual(await read(store, legacy), []);
    assert.equal(db.transactions.length, transactions);
});

test('unregistered, mismatched and consumed discovery lists cannot authorize a partition projection', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new UserDataStorage();
    await store.write({
        ...initialData(),
        library: enabled,
        profileSyncPreferences: prefs,
        activityReadConsent: consent(main),
    });
    const start = db.transactions.length;
    const signal = new AbortController().signal;
    const candidate = structuredClone(list);
    const attempt = () =>
        store.readResumePrefetchEligibility(
            enabled,
            candidate,
            signal,
            () => true
        );
    assert.deepEqual(await attempt(), []);
    rememberAuthenticatedPrefetchList(candidate, {
        ...enabled,
        token: 'wrong-owner',
    });
    assert.deepEqual(await attempt(), []);
    assert.equal(db.transactions.length, start);
    rememberAuthenticatedPrefetchList(candidate, enabled);
    candidate.profiles[0] = { ...main, hasPin: true }; // Changed list must fail closed.
    assert.deepEqual(await attempt(), []);
    candidate.profiles[0] = main;
    rememberAuthenticatedPrefetchList(candidate, enabled);
    assert.deepEqual(
        (await attempt()).map((entry) => entry.profileId),
        [main.id]
    );
    assert.deepEqual(await attempt(), []);
});

test('explicit off survives refresh and grant changes while a new owner never inherits a prefetch grant', () => {
    const pending = chooseProfileSync(base, 'all');
    assert.equal(validResumePrefetchGrant(pending), undefined);
    const confirmed = chooseProfileSync(pending, 'all', true);
    assert.equal(validResumePrefetchGrant(confirmed), undefined);
    const optedIn = chooseResumePrefetch(confirmed, true);
    const refresh = (token: string) =>
        mergeServerProfileLibrary(
            { ...initialData(), library: optedIn },
            { settings: { ...base, token }, sources: [] },
            true,
            'all',
            true
        ).library;
    assert.deepEqual(
        validResumePrefetchGrant(refresh(base.token)),
        optedIn.resumePrefetch
    );
    assert.equal(validResumePrefetchGrant(refresh('replacement')), undefined);
    const disabled = chooseResumePrefetch(optedIn, false);
    assert.equal(validResumePrefetchGrant(disabled), undefined);
    const refreshed = mergeServerProfileLibrary(
        { ...initialData(), library: disabled },
        { settings: base, sources: [] },
        true,
        'all',
        true
    );
    assert.equal(refreshed.library?.resumePrefetchDisabled, true);
    assert.equal(validResumePrefetchGrant(refreshed.library), undefined);
    const changed = chooseProfileSync(
        chooseProfileSync(disabled, 'local'),
        'all',
        true
    );
    assert.equal(validResumePrefetchGrant(changed), undefined);
    assert.ok(validResumePrefetchGrant(chooseResumePrefetch(changed, true)));
    assert.equal(
        validResumePrefetchGrant(chooseProfileSync(confirmed, 'all', false)),
        undefined
    );
    assert.equal(
        validResumePrefetchGrant({ ...confirmed, token: 'replacement' }),
        undefined
    );
    assert.equal(
        validResumePrefetchGrant({
            ...confirmed,
            resumePrefetch: { ...grant, grantGeneration: 'stale' },
        }),
        undefined
    );
});
