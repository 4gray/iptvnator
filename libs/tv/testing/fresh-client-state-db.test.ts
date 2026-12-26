import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
    UserDataStorage,
    freshClientStateDatabase,
    createFreshStateDatabase,
    nativeFreshStateStore,
    FRESH_STATE_KEY,
    FRESH_STATE_LIMIT,
} from '@iptvnator/tv/data-access';
import { initialData } from '@iptvnator/tv/util';

const owner = 'com.iptvnator.tv.serverclient';
const kind = owner + '.serverclient-state:1';
const global = globalThis as Record<string, unknown>;

function nativeFixture(t: TestContext) {
    const saved = new Map<string, Record<string, unknown>[]>();
    let revision = 0,
        fail = false,
        idbOpens = 0;
    const calls: Array<{ method: string; input: Record<string, unknown> }> = [];
    class Bridge {
        onservicecallback?: (text: string) => void;
        cancel() {
            /* no external operation */
        }
        call(uri: string, payload: string) {
            assert.match(uri, /^luna:\/\/com\.palm\.db\//);
            const method = uri.split('/').pop();
            assert.ok(method);
            const input = JSON.parse(payload);
            calls.push({ method, input });
            let answer: object = { returnValue: true };
            if (method === 'putKind') {
                assert.equal(input.owner, owner);
                assert.equal(input.private, true);
                assert.equal(input.sync, false);
            } else if (method === 'find') {
                const rows = saved.get(input.query.from) ?? [];
                answer = {
                    returnValue: true,
                    results: rows.filter(
                        (row) =>
                            !input.query.where ||
                            row.slot === input.query.where[0].val
                    ),
                };
            } else if (method === 'put') {
                const row = input.objects[0];
                const rows = saved.get(row._kind) ?? [];
                const current = rows.find((value) => value._id === row._id);
                if (fail || (current && current._rev !== row._rev))
                    answer = { returnValue: false };
                else {
                    const next = {
                        ...row,
                        _id: row._id ?? 'row-' + ++revision,
                        _rev: ++revision,
                    };
                    saved.set(row._kind, [
                        ...rows.filter((value) => value !== current),
                        next,
                    ]);
                }
            } else assert.fail('unexpected DB8 method ' + method);
            queueMicrotask(() =>
                this.onservicecallback?.(JSON.stringify(answer))
            );
        }
    }
    const replace = (name: string, value: unknown) => {
        const previous = Object.getOwnPropertyDescriptor(global, name);
        Object.defineProperty(global, name, {
            value,
            configurable: true,
            writable: true,
        });
        t.after(() =>
            previous
                ? Object.defineProperty(global, name, previous)
                : Reflect.deleteProperty(global, name)
        );
    };
    replace('__TV_BUILD_INFO__', { appId: owner });
    replace('__TV_FRESH_STORAGE_NAMESPACE__', 'iptvnator-fresh-client-v1:');
    replace('window', {
        PalmServiceBridge: Bridge,
        PalmSystem: { identifier: owner },
        location: { origin: 'file://' + owner, protocol: 'file:' },
    });
    replace('indexedDB', {
        open() {
            idbOpens++;
            throw new DOMException(
                'Internal error opening backing store for indexedDB.open.',
                'UnknownError'
            );
        },
    });
    replace('localStorage', {
        getItem(key: string) {
            assert.ok(key.startsWith('iptvnator-fresh-client-v1:'));
            return null;
        },
    });
    return {
        saved,
        calls,
        fail: () => {
            fail = true;
        },
        idbOpens: () => idbOpens,
    };
}

function put(db: IDBDatabase, key: string, value: unknown, abort = false) {
    return new Promise<void>((resolve, reject) => {
        const tx = db.transaction('state', 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? Error('aborted'));
        const req = tx.objectStore('state').put(value, key);
        if (abort) req.onsuccess = () => tx.abort();
    });
}
function get(db: IDBDatabase, key: string) {
    return new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction('state', 'readonly');
        const req = tx.objectStore('state').get(key);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
    });
}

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
