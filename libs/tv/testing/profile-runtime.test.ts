import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UserDataRepository,
    UserDataStorage,
    sameFavoriteScope,
    favoriteContextKey,
    queueFavorite,
    pendingFavorites,
    mergeFavoriteSource,
    ProfileRuntime,
} from '@iptvnator/tv/data-access';
import {
    profileScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { fakeIndexedDb } from './fake-idb';
import {
    liveItem,
    sharedData,
    source,
    context,
    address,
} from './favorites-fixture';
import { settle } from './catalog-fixtures';

const aId = '11111111-2222-4333-8444-555555555555';
const bId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const defaultProfile: ServerProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#123456',
    kids: false,
    hasPin: false,
    sortOrder: 0,
};
const a: ServerProfile = {
    ...defaultProfile,
    id: aId,
    scope: profileScope(aId),
    name: 'Robin',
    sortOrder: 1,
    hasPin: true,
};
const b: ServerProfile = {
    ...a,
    id: bId,
    scope: profileScope(bId),
    name: 'Taylor',
    sortOrder: 2,
    hasPin: false,
};
const info = {
    service: 'iptvnator',
    apiVersion: 1,
    instanceId: 'inst-1',
    storage: 'server',
    auth: 'token',
    capabilities: ['profiles-v1'],
};
const list = { enabled: true, revision: 1, profiles: [defaultProfile, a, b] };
const media = (title: string) => ({ ...liveItem, title });
const signal = () => new AbortController().signal;

function server(
    t: Parameters<typeof fakeIndexedDb>[0],
    unlock?: () => Promise<Response>
) {
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/instance')) return Response.json(info);
        if (path.endsWith('/profiles')) return Response.json(list);
        if (path.endsWith('/unlock'))
            return unlock ? unlock() : Response.json({ unlocked: true });
        throw Error('Unexpected profile request');
    };
    t.after(() => {
        globalThis.fetch = original;
    });
}
async function setup(t: Parameters<typeof fakeIndexedDb>[0]) {
    const db = fakeIndexedDb(t);
    const storage = new UserDataStorage();
    const base = sharedData();
    assert.ok(base.library);
    const library = { ...base.library, token: 'synthetic-token' };
    const data = { ...base, favorites: [media('Default')], library };
    await storage.write(data);
    const repo = new UserDataRepository(storage, () => undefined);
    await repo.load();
    return { storage, repo, db, library };
}

test('verified named choice restores its own consent; Default survives and global theme persists separately', async (t) => {
    server(t);
    const { storage, repo, library } = await setup(t);
    const owner = repo.owner;
    const defaultStart = repo.data;
    await storage.updateProfileState(library, a, (state) => ({
        ...state,
        favorites: [media('A')],
        favoritesMode: 'shared',
        favoritesConsent: 'hidden-consent',
    }));
    let retired = 0;
    await repo.activateProfile(aId, '1234', signal(), () => retired++);
    assert.equal(retired, 1);
    assert.equal(repo.isNamedProfile, true);
    assert.equal(repo.data.favorites[0].title, 'A');
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.equal(repo.data.favoritesConsent, 'hidden-consent');
    await assert.rejects(
        repo.update((data) => ({ ...data, favorites: [media('Stale')] }), owner)
    );
    await repo.update((data) => ({ ...data, favorites: [media('A updated')] }));
    await repo.update((data) => ({ ...data, layout: 'shelf' }));
    await repo.update((data) => ({
        ...data,
        favoritesMode: 'shared',
        favoritesConsent: 'new',
    }));
    await assert.rejects(
        repo.update((data) => ({ ...data, layout: 'cinema', favorites: [] }))
    );
    const stored = await storage.readProfileState(library, a);
    assert.equal(stored.favorites[0].title, 'A updated');
    assert.equal(stored.favoritesConsent, 'new');
    assert.equal(stored.favoritesMode, 'shared');
    const defaults = await storage.read();
    assert.equal(defaults.favorites[0].title, 'Default');
    assert.equal(defaults.layout, 'shelf');
    await repo.returnToDefault(() => retired++);
    assert.equal(retired, 2);
    assert.equal(repo.data.favorites[0].title, 'Default');
    assert.equal(repo.data.favoritesMode, 'shared');
    assert.equal(repo.data.layout, 'shelf');
    assert.equal(
        sameFavoriteScope(repo.data, defaultStart),
        false,
        'old Default outbox work cannot resume after return'
    );
});

test('late timer/profile A write cannot update B or revived Default', async (t) => {
    server(t);
    const { repo, storage, library } = await setup(t);
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    const aOwner = repo.owner;
    const captured = () =>
        repo.update(
            (data) => ({ ...data, favorites: [media('Old timer')] }),
            aOwner
        );
    await repo.activateProfile(bId, '', signal(), () => undefined);
    await assert.rejects(captured());
    assert.equal(repo.data.favorites.length, 0);
    assert.deepEqual(
        (await storage.readProfileState(library, a)).favorites,
        []
    );
    await repo.returnToDefault(() => undefined);
    await assert.rejects(captured());
    assert.equal(repo.data.favorites[0].title, 'Default');
});

test('concurrent unlock results publish only the latest choice', async (t) => {
    let resolve!: (response: Response) => void;
    let waiting = false;
    server(t, () => {
        waiting = true;
        return new Promise((done) => {
            resolve = done;
        });
    });
    const { repo } = await setup(t);
    let retired = 0;
    const first = repo.activateProfile(aId, '1234', signal(), () => retired++);
    const rejected = assert.rejects(first);
    for (let i = 0; i < 200 && !waiting; i++) await settle();
    assert.ok(waiting);
    await repo.activateProfile(bId, '', signal(), () => retired++);
    resolve(Response.json({ unlocked: true }));
    await rejected;
    assert.equal(retired, 1);
    assert.equal(repo.activeProfile?.id, bId);
});

test('failed profile read keeps previous projection and never replaces its records', async (t) => {
    server(t);
    const { repo, db, storage, library } = await setup(t);
    await storage.updateProfileState(library, a, (state) => ({
        ...state,
        favorites: [media('A')],
    }));
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    db.failRequest = (operation) => operation === 'get';
    await assert.rejects(
        repo.activateProfile(bId, '', signal(), () => undefined)
    );
    db.failRequest = undefined;
    assert.equal(repo.activeProfile?.id, aId);
    assert.equal(repo.data.favorites[0].title, 'A');
    assert.equal((await storage.read()).favorites[0].title, 'Default');
});

test('changing the exact library connection during verification prevents activation; named mode refuses replacement', async (t) => {
    let resolve!: (response: Response) => void;
    let waiting = false;
    server(t, () => {
        waiting = true;
        return new Promise((done) => {
            resolve = done;
        });
    });
    const { repo } = await setup(t);
    let retired = 0;
    const pending = repo.activateProfile(
        aId,
        '1234',
        signal(),
        () => retired++
    );
    const rejected = assert.rejects(pending);
    for (let i = 0; i < 200 && !waiting; i++) await settle();
    assert.ok(waiting);
    await repo.update((data) => {
        assert.ok(data.library);
        return {
            ...data,
            library: { ...data.library, token: 'replacement-token' },
        };
    });
    resolve(Response.json({ unlocked: true }));
    await rejected;
    assert.equal(retired, 0);
    assert.equal(repo.isNamedProfile, false);
    await repo.activateProfile(bId, '', signal(), () => retired++);
    await assert.rejects(
        repo.update((data) => ({ ...data, library: undefined }))
    );
    assert.equal(repo.isNamedProfile, true);
    assert.equal(repo.data.library?.token, 'replacement-token');
});

test('runtime activation stops/checkpoints old playback, retires routes and fences captured saves', async (t) => {
    server(t);
    const { repo, storage, library } = await setup(t);
    const active: { current?: ReturnType<ProfileRuntime['capture']> } = {};
    let stopping: Promise<void> | undefined;
    const order: string[] = [];
    const movie = { ...liveItem, kind: 'movie' as const };
    const progress = { item: movie, seconds: 23, duration: 100, updated: 10 };
    const runtime = new ProfileRuntime(
        repo,
        {
            stop: () => {
                order.push('stop');
                if (active.current?.playback.owns())
                    stopping = active.current.playback.save(progress);
            },
            clearDiagnostic: () => order.push('diagnostic'),
        },
        () => order.push('routes/browse/retries')
    );
    await runtime.activate(aId, '1234', signal());
    const current = (active.current = runtime.capture());
    order.length = 0;
    const oldSave = current.playback.save;
    const oldUpdate = current.update;
    await runtime.activate(bId, '', signal());
    await stopping;
    assert.deepEqual(order, ['stop', 'diagnostic', 'routes/browse/retries']);
    assert.equal(
        (await storage.readProfileState(library, a)).positions[movie.id]
            .seconds,
        23
    );
    assert.deepEqual(repo.data.positions, {});
    assert.equal(current.owns(), false);
    await assert.rejects(oldSave({ ...progress, seconds: 99 }));
    await assert.rejects(
        oldUpdate((d) => ({ ...d, favorites: [media('A stale')] }))
    );
    assert.equal(repo.data.favorites.length, 0);
    const bSession = runtime.capture();
    await bSession.playback.save({ ...progress, seconds: 40 });
    assert.equal(repo.data.positions[movie.id].seconds, 40);
    assert.equal(
        (await storage.readProfileState(library, a)).positions[movie.id]
            .seconds,
        23
    );
    await runtime.returnToDefault();
    assert.equal(bSession.owns(), false);
    assert.equal(repo.data.favorites[0]?.title, 'Default');
});

test('cancelled or denied unlock does not stop playback or retire the current view', async (t) => {
    let resolve!: (response: Response) => void;
    let attempts = 0;
    server(t, () => {
        attempts++;
        return new Promise((done) => {
            resolve = done;
        });
    });
    const { repo } = await setup(t);
    let retired = 0;
    const runtime = new ProfileRuntime(
        repo,
        { stop: () => retired++, clearDiagnostic: () => retired++ },
        () => retired++
    );
    const owner = repo.owner;
    for (const denied of [false, true]) {
        const expected = attempts + 1;
        const abort = new AbortController();
        const choosing = runtime.activate(aId, '1234', abort.signal);
        const rejected = assert.rejects(choosing);
        for (let i = 0; i < 200 && attempts < expected; i++) await settle();
        assert.equal(attempts, expected);
        if (!denied) abort.abort();
        resolve(
            denied
                ? Response.json({ code: 'pin_locked' }, { status: 429 })
                : Response.json({ unlocked: true })
        );
        await rejected;
        assert.equal(retired, 0);
        assert.equal(repo.owner, owner);
        assert.equal(repo.data.favorites[0]?.title, 'Default');
    }
});

test('named queue and merge preserve exact profile and consent without affecting identical Default or sibling IDs', async (t) => {
    server(t);
    const { repo, storage, library } = await setup(t);
    await storage.updateProfileState(library, a, (state) => ({
        ...state,
        favoritesMode: 'shared',
        favoritesConsent: 'a-consent',
        // PR8 allowed the original context key inside this exact partition.
        sharedFavoriteContexts: {
            [favoriteContextKey('inst-1', context.sourceId)]: context,
        },
    }));
    await repo.activateProfile(aId, '1234', signal(), () => undefined);
    const original = repo.data;
    assert.ok(
        original.sharedFavoriteContexts[
            favoriteContextKey('inst-1', context.sourceId, a.scope)
        ]
    );
    await repo.update(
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
    const [pending] = pendingFavorites(repo.data);
    assert.equal(pending.entry.address.scope, a.scope);
    assert.equal(
        pending.entry.record.pending[0].consentGeneration,
        'a-consent'
    );
    assert.equal(sameFavoriteScope(repo.data, original), true);
    const named = repo.data;
    assert.throws(() =>
        mergeFavoriteSource(
            named,
            source,
            context,
            [{ address, state: { revision: 1, member: true } }],
            new Map()
        )
    );
    await repo.activateProfile(bId, '', signal(), () => undefined);
    assert.deepEqual(pendingFavorites(repo.data), []);
    assert.equal(sameFavoriteScope(repo.data, named), false);
    assert.equal(Object.keys((await storage.read()).sharedFavorites).length, 0);
    assert.equal(
        Object.keys(
            (await storage.readProfileState(library, a)).sharedFavorites
        ).length,
        1
    );
});
