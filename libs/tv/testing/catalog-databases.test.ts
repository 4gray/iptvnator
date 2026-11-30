import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { IndexedDbCatalogStore } from '@iptvnator/tv/data-access';
import { NOW, settle } from './catalog-fixtures';
import { fakeIndexedDb, type FakeIndexedDb } from './fake-idb';

type Row = Record<string, unknown>;
const PREFIX = 'iptvnator-tv-list-';
const lists = (db: FakeIndexedDb) =>
    db.names().filter((name) => name.startsWith(PREFIX));
const entry = (rows: Row[]) => ({ rows, savedAt: NOW });
const named = (count: number, label: string) =>
    Array.from({ length: count }, (_, i) => ({
        stream_id: i + 1,
        name: `${label} ${i}`,
    }));
const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
/** Reports the space the databases use, against `quota()`. */
function storage(t: TestContext, db: FakeIndexedDb, quota: () => number) {
    Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
            estimate: async () => ({ usage: db.usage(), quota: quota() }),
        },
    });
    t.after(() => {
        Reflect.deleteProperty(navigator, 'storage');
    });
}
/** Creates a database the way another version or app would. */
const create = (name: string, store: string) =>
    new Promise<void>((resolve) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(store);
        request.onsuccess = () => {
            const transaction = request.result.transaction(store, 'readwrite');
            transaction.objectStore(store).put({ rows: named(3, 'Old') }, 0);
            transaction.oncomplete = () => {
                request.result.close();
                resolve();
            };
        };
    });

test('a stored list reads back as it was written, also fields only some rows have', async (t) => {
    fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const rows: Row[] = [
        {
            stream_id: 1,
            name: 'One',
            year: null,
            genre: '',
            rating: 0,
            adult: false,
            tags: ['a', 'b'],
            info: { nested: { deep: 1 } },
        },
        { stream_id: 2, title: 'Two', 'odd key': 'kept' },
        JSON.parse('{"__proto__": {"polluted": true}, "stream_id": 3}'),
        {},
        // Enough rows for several records.
        ...named(25000, 'Film'),
    ];
    assert.equal(
        await store.write('source', 'vod', 'account', entry(rows)),
        true
    );
    const read = await store.read('source', 'vod', 'account');
    assert.equal(read?.savedAt, NOW);
    assert.deepEqual(read?.rows.slice(0, 2), rows.slice(0, 2));
    assert.deepEqual(read?.rows[2], { stream_id: 3 }, 'no prototype is set');
    assert.equal(Object.getPrototypeOf(read?.rows[2]), Object.prototype);
    assert.deepEqual(read?.rows.slice(3), rows.slice(3));
    assert.equal(
        await store.read('source', 'vod', 'other account'),
        undefined,
        'another account’s list is not read'
    );
});

test('a list saved again replaces its copy and deletes the database it was in', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (rows: Row[]) =>
        store.write('source', 'vod', 'account', entry(rows));
    assert.equal(await save(named(3, 'Old')), true);
    const [old] = lists(db);
    assert.equal(await save(named(2, 'New')), true);
    const [current, ...more] = lists(db);
    assert.notEqual(current, old);
    assert.deepEqual(more, [], 'the replaced copy is deleted');
    assert.deepEqual(db.keys('lists'), [current.slice(PREFIX.length)]);
    assert.deepEqual(
        (await store.read('source', 'vod', 'account'))?.rows,
        named(2, 'New')
    );
});

test('a save that fails keeps the previous copy and deletes what it wrote', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('source', 'vod', 'account', entry(named(3, 'Kept'))),
        true
    );
    const kept = lists(db);
    // The second of three records fails.
    let records = 0;
    db.hold = (transaction) =>
        transaction.mode === 'readwrite' &&
        transaction.database.startsWith(PREFIX) &&
        ++records === 2;
    const saving = store.write(
        'source',
        'vod',
        'account',
        entry(named(25000, 'Lost'))
    );
    await until(() => db.held.length === 1);
    db.hold = undefined;
    db.release(new DOMException('The disk failed.', 'UnknownError'));
    assert.equal(await saving, false);
    assert.deepEqual(lists(db), kept, 'only the previous copy remains');
    assert.equal(db.keys('lists').length, 1, 'and only it is noted');
    assert.deepEqual(
        (await store.read('source', 'vod', 'account'))?.rows,
        named(3, 'Kept')
    );
});

test('pruning deletes removed sources’ lists and what an interrupted save wrote', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (sourceId: string, part: string, label: string) =>
        store.write(sourceId, part, 'account', entry(named(2, label)));
    assert.equal(await save('kept', 'vod', 'Kept'), true);
    assert.equal(await save('gone', 'vod', 'Gone'), true);
    // The app stops while another save is being written.
    db.hold = (transaction) =>
        transaction.mode === 'readwrite' &&
        transaction.database.startsWith(PREFIX);
    void new IndexedDbCatalogStore().write(
        'kept',
        'series',
        'account',
        entry(named(2, 'Cut'))
    );
    await until(() => db.held.length === 1);
    assert.equal(lists(db).length, 3);
    db.hold = undefined;
    // Chromium 68 cannot list databases: the notes find the interrupted one.
    await new IndexedDbCatalogStore().prune(new Map([['kept', 'account']]));
    assert.equal(lists(db).length, 1);
    assert.deepEqual(db.keys('headers'), [['kept', 'vod']]);
    assert.equal(db.keys('lists').length, 1);
    assert.deepEqual(
        (await store.read('kept', 'vod', 'account'))?.rows,
        named(2, 'Kept')
    );
});

test('where the browser lists its databases, pruning also deletes list databases nothing notes', async (t) => {
    const db = fakeIndexedDb(t, { listsDatabases: true });
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('kept', 'vod', 'account', entry(named(2, 'Kept'))),
        true
    );
    await create(`${PREFIX}stray`, 'chunks');
    assert.equal(lists(db).length, 2);
    await store.prune(new Map([['kept', 'account']]));
    assert.equal(lists(db).length, 1);
    assert.equal((await store.read('kept', 'vod', 'account'))?.rows.length, 2);
});

test('lists stored by an earlier version are deleted, which frees their space', async (t) => {
    const db = fakeIndexedDb(t);
    await create('iptvnator-tv-catalogs', 'chunks');
    const store = new IndexedDbCatalogStore();
    assert.equal(await store.read('source', 'vod', 'account'), undefined);
    assert.deepEqual(db.names(), ['iptvnator-tv-lists']);
});

test('a TV too full for a list deletes other sources’ lists, then the list’s previous copy', async (t) => {
    const db = fakeIndexedDb(t);
    let quota = Infinity;
    storage(t, db, () => quota);
    const store = new IndexedDbCatalogStore();
    const save = (sourceId: string, label: string) =>
        store.write(sourceId, 'vod', 'account', entry(named(500, label)));
    assert.equal(await save('other', 'Other'), true);
    assert.equal(await save('shown', 'First'), true);
    // Without the other source's list a new copy fits beside the first.
    quota = db.usage() / 0.85;
    assert.equal(await save('shown', 'Second'), true);
    assert.deepEqual(db.keys('headers'), [['shown', 'vod']]);
    // Now only deleting the first copy makes room for the next.
    quota = db.usage() / 0.85;
    assert.equal(await save('shown', 'Third'), true);
    assert.equal(lists(db).length, 1);
    assert.deepEqual(
        (await store.read('shown', 'vod', 'account'))?.rows,
        named(500, 'Third')
    );
});

test('clearing deletes every list database and the index', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (sourceId: string, part: string) =>
        store.write(sourceId, part, 'account', entry(named(2, sourceId)));
    assert.equal(await save('a', 'vod'), true);
    assert.equal(await save('b', 'series'), true);
    assert.equal(await store.clear(), true);
    assert.deepEqual(db.names(), []);
    assert.equal(await save('a', 'vod'), true, 'lists are saved again later');
});

test('a list saved while every list is being deleted keeps no database', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('a', 'vod', 'account', entry(named(2, 'A'))),
        true
    );
    // Deleting that list takes a while; nothing else does.
    let deleted!: () => void;
    db.deleting = new Promise<void>((resolve) => (deleted = resolve));
    const clearing = store.clear();
    await until(() => db.deletions.some((name) => name.startsWith(PREFIX)));
    db.deleting = undefined;
    // This save starts after the deletion listed what to delete.
    const saved = await store.write(
        'b',
        'vod',
        'account',
        entry(named(2, 'B'))
    );
    deleted();
    assert.equal(await clearing, true);
    assert.equal(saved, false, 'the list is not kept');
    assert.deepEqual(db.names(), [], 'nor is its database');
});
