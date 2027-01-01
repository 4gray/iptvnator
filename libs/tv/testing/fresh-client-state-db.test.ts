import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    UserDataStorage,
    freshClientStateDatabase,
    createFreshStateDatabase,
    nativeFreshStateStore,
    FRESH_STATE_KEY,
    FRESH_STATE_LIMIT,
} from '@iptvnator/tv/data-access';
import { initialData, tvStorageKey } from '@iptvnator/tv/util';
import {
    owner,
    kind,
    nativeFixture,
    put,
    get,
} from './fresh-client-state-fixture';

test('fresh physical server client bypasses only its unavailable browser store and keeps paired settings durable across reloads and renewal', async (t) => {
    const fixture = nativeFixture(t);
    const open = () => freshClientStateDatabase(owner);
    let storage = new UserDataStorage(undefined, open);
    const blank = await storage.read();
    assert.equal(blank.library, undefined);
    const first = {
        ...initialData(),
        library: {
            url: 'https://synthetic.test/api',
            token: 'x'.repeat(43),
            instanceId: 'fixture',
            lastSync: 0,
            originals: {},
        },
    };
    await storage.write(first);
    storage.close();
    storage = new UserDataStorage(undefined, open);
    const persisted = await storage.read();
    assert.deepEqual(persisted.library, first.library);
    const renewed = { ...first.library, token: 'y'.repeat(43) };
    await storage.write({ ...persisted, library: renewed });
    storage.close();
    storage = new UserDataStorage(undefined, open);
    assert.deepEqual((await storage.read()).library, renewed);
    const profile = {
        id: '85a3e9fd-d91b-4752-ac3d-676ec17aab23',
        scope: 'profile:85a3e9fd-d91b-4752-ac3d-676ec17aab23' as const,
        name: 'Synthetic Adult',
        colour: '#123456',
        hasPin: false,
        kids: false,
        sortOrder: 1,
    };
    const other = {
        ...profile,
        id: '91a3e9fd-d91b-4752-ac3d-676ec17aab23',
        scope: 'profile:91a3e9fd-d91b-4752-ac3d-676ec17aab23' as const,
    };
    const library = (await storage.read()).library;
    assert.ok(library);
    await storage.updateProfileState(library, profile, (current) => ({
        ...current,
        favoriteScope: 'current',
    }));
    storage.close();
    storage = new UserDataStorage(undefined, open);
    await storage.read();
    assert.equal(
        (await storage.readProfileState(library, profile)).favoriteScope,
        'current'
    );
    assert.equal(
        (await storage.readProfileState(library, other)).favoriteScope,
        'all'
    );
    assert.equal(fixture.idbOpens(), 0);
    assert.equal(fixture.saved.get(kind)?.length, 1);
    assert.ok(fixture.calls.every((call) => !('network' in call.input)));
    storage.close();
});

test('fresh private transaction abort, oversize and rejected DB8 save preserve the last durable row', async (t) => {
    const fixture = nativeFixture(t);
    const store = nativeFreshStateStore(owner);
    assert.ok(store);
    const db = await createFreshStateDatabase(store);
    await put(db, 'user', { version: 1, data: { test: 'first' } });
    await assert.rejects(
        put(db, 'user', { version: 1, data: { test: 'aborted' } }, true)
    );
    assert.deepEqual(await get(db, 'user'), {
        version: 1,
        data: { test: 'first' },
    });
    await assert.rejects(
        put(db, 'user', {
            version: 1,
            data: { oversize: 'a'.repeat(FRESH_STATE_LIMIT) },
        }),
        /budget exceeded/
    );
    assert.deepEqual(await get(db, 'user'), {
        version: 1,
        data: { test: 'first' },
    });
    fixture.fail();
    await assert.rejects(
        put(db, 'user', { version: 1, data: { test: 'failed' } })
    );
    assert.deepEqual(await get(db, 'user'), {
        version: 1,
        data: { test: 'first' },
    });
    assert.equal(fixture.saved.get(kind)?.length, 1);
    assert.equal(
        (await store.getItem(FRESH_STATE_KEY))?.includes('"first"'),
        true
    );
    db.close();
});

test('foreign owner is refused before DB8; ordinary unreadable storage is not interpreted as empty', async (t) => {
    const fixture = nativeFixture(t);
    await assert.rejects(
        freshClientStateDatabase('com.iptvnator.tv.nightly'),
        /could not be verified/
    );
    assert.equal(fixture.calls.length, 0);
    await assert.rejects(
        new UserDataStorage().read(),
        /Internal error opening backing store/
    );
    assert.equal(fixture.idbOpens(), 1);
    assert.equal(fixture.calls.length, 0);
});

test('two isolated stores reject a stale revision and preserve the committed snapshot', async (t) => {
    nativeFixture(t);
    const first = nativeFreshStateStore(owner),
        second = nativeFreshStateStore(owner);
    assert.ok(first && second);
    assert.equal(await first.getItem(FRESH_STATE_KEY), null);
    await first.setItem(FRESH_STATE_KEY, 'initial');
    assert.equal(await second.getItem(FRESH_STATE_KEY), 'initial');
    await first.setItem(FRESH_STATE_KEY, 'committed');
    await assert.rejects(
        second.setItem(FRESH_STATE_KEY, 'stale'),
        /could not be verified/
    );
    assert.equal(await second.getItem(FRESH_STATE_KEY), 'committed');
});

test('Nightly Server Client uses distinct DB8 kind, global row and owner envelope; no browser state or cross-app migration', async (t) => {
    const fixture = nativeFixture(t);
    const classic = await freshClientStateDatabase(owner);
    await put(classic, 'user', { version: 1, data: { test: 'classic' } });
    classic.close();
    const nightlyOwner = 'com.iptvnator.tv.nightly.serverclient';
    await assert.rejects(
        freshClientStateDatabase(nightlyOwner),
        /could not be verified/
    );
    fixture.switchOwner(nightlyOwner);
    await assert.rejects(
        freshClientStateDatabase(owner),
        /could not be verified/
    );
    const night = await freshClientStateDatabase(nightlyOwner);
    assert.equal(await get(night, 'user'), undefined);
    await put(night, 'user', { version: 1, data: { test: 'nightly' } });
    const nightlyKind = nightlyOwner + '.serverclient-state:1';
    assert.notEqual(
        fixture.saved.get(kind)?.[0]._id,
        fixture.saved.get(nightlyKind)?.[0]._id
    );
    assert.equal(
        JSON.parse(String(fixture.saved.get(nightlyKind)?.[0].payload)).owner,
        nightlyOwner
    );
    assert.equal(fixture.idbOpens(), 0);
    night.close();
    const reopened = await freshClientStateDatabase(nightlyOwner);
    assert.deepEqual(await get(reopened, 'user'), {
        version: 1,
        data: { test: 'nightly' },
    });
    reopened.close();
    fixture.switchOwner(owner);
    const original = await freshClientStateDatabase(owner);
    assert.deepEqual(await get(original, 'user'), {
        version: 1,
        data: { test: 'classic' },
    });
    original.close();
});

test('new TV storage namespace separates old file-origin keys without changing existing packages', () => {
    const prefix = 'iptvnator-nightly-serverclient:';
    for (const key of [
        'iptvnator-tv-user-data',
        'iptvnator-tv-lists',
        'iptvnator-tv-list-',
        'iptvnator.tv.log',
    ]) {
        assert.equal(tvStorageKey(key, ''), key);
        assert.equal(tvStorageKey(key, prefix), prefix + key);
    }
    assert.throws(() => tvStorageKey('user', 'foreign:'));
});
