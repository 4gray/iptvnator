import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IndexedDbCatalogStore } from '@iptvnator/tv/data-access';
import { settle } from './catalog-fixtures';
import { fakeIndexedDb, type FakeIndexedDb } from './fake-idb';
import {
    create,
    entry,
    INDEX,
    inList,
    isList,
    lists,
    named,
    PREFIX,
    storage,
    until,
} from './list-db-fixtures';

/** True while a header change waits for the header it replaces. */
const changingHeader = (db: FakeIndexedDb) =>
    db.transactions.some(
        (transaction) =>
            transaction.database === INDEX &&
            transaction.mode === 'readwrite' &&
            transaction.operations.includes('get') &&
            !transaction.finished
    );
/** Commits a note the way a save does before it creates its database. */
const noteList = (generation: string) =>
    new Promise<void>((resolve) => {
        const request = indexedDB.open(INDEX);
        request.onsuccess = () => {
            const transaction = request.result.transaction(
                'lists',
                'readwrite'
            );
            transaction
                .objectStore('lists')
                .put({ sourceId: 'b', part: 'vod' }, generation);
            transaction.oncomplete = () => {
                request.result.close();
                resolve();
            };
        };
    });

test('clearing deletes every list database; the index stays, naming none', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (sourceId: string, part: string) =>
        store.write(sourceId, part, 'account', entry(named(2, sourceId)));
    assert.equal(await save('a', 'vod'), true);
    assert.equal(await save('b', 'series'), true);
    assert.equal(await store.clear(), true);
    assert.deepEqual(db.names(), [INDEX]);
    assert.deepEqual(db.keys('headers'), []);
    assert.deepEqual(db.keys('lists'), []);
    assert.equal(await save('a', 'vod'), true, 'lists are saved again later');
});

test('clearing answers whether it freed any space; a list it could not delete stays noted for a later prune', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (part: string) =>
        store.write('a', part, 'account', entry(named(2, part)));
    assert.equal(await save('vod'), true);
    const [stuck] = lists(db);
    assert.equal(await save('series'), true);
    db.failDeletion = (name) => name === stuck;
    assert.equal(await store.clear(), true, 'a save may use the space freed');
    assert.deepEqual(lists(db), [stuck]);
    assert.deepEqual(db.keys('headers'), [], 'no header names it');
    assert.deepEqual(db.keys('lists'), [stuck.slice(PREFIX.length)]);
    assert.equal(await store.clear(), false, 'nothing more was freed');
    db.failDeletion = undefined;
    // Chromium 68 cannot list databases: only the note finds it.
    await new IndexedDbCatalogStore().prune(new Map());
    assert.deepEqual(lists(db), []);
    assert.deepEqual(db.keys('lists'), []);
});

test('a save that starts while every list is being deleted creates nothing', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('a', 'vod', 'account', entry(named(2, 'A'))),
        true
    );
    // Deleting that list takes a while.
    let deleted!: () => void;
    db.deleting = new Promise<void>((resolve) => (deleted = resolve));
    const clearing = store.clear();
    await until(() => db.deletions.some(isList));
    db.deleting = undefined;
    // A large save starts meanwhile. Its second record takes a while, and
    // the app may stop then.
    let records = 0;
    db.hold = (transaction) =>
        transaction.mode === 'readwrite' &&
        inList(transaction) &&
        ++records === 2;
    void store.write('b', 'vod', 'account', entry(named(25000, 'B')));
    for (let i = 0; i < 20; i++) await settle();
    deleted();
    assert.equal(await clearing, true);
    // After a restart, no database is left that the index does not name.
    await new IndexedDbCatalogStore().prune(new Map());
    assert.deepEqual(lists(db), []);
});

test('a database a save creates after every list was deleted stays noted until a prune deletes it', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    await store.prune(new Map());
    // A save noted its database and has not created it yet.
    await noteList('late');
    assert.equal(await store.clear(), false, 'it frees nothing that exists');
    // It creates the database only now, then the app stops.
    await create(`${PREFIX}late`, 'chunks');
    await new IndexedDbCatalogStore().prune(new Map());
    assert.deepEqual(lists(db), []);
    assert.deepEqual(db.keys('lists'), []);
});

test('deleting lists stored in the earlier layout counts as freeing space', async (t) => {
    const db = fakeIndexedDb(t);
    await create('iptvnator-tv-catalogs', 'chunks');
    assert.equal(await new IndexedDbCatalogStore().clear(), true);
    assert.deepEqual(db.names(), [INDEX]);
});

test('the earlier layout still being deleted when a full TV clears the lists counts as freed', async (t) => {
    const db = fakeIndexedDb(t);
    await create('iptvnator-tv-catalogs', 'chunks');
    const store = new IndexedDbCatalogStore();
    // The app's start deletes the earlier layout, which takes a while.
    let deleted!: () => void;
    db.deleting = new Promise<void>((resolve) => (deleted = resolve));
    const pruning = store.prune(new Map());
    await until(() => db.deletions.includes('iptvnator-tv-catalogs'));
    db.deleting = undefined;
    const clearing = store.clear();
    deleted();
    await pruning;
    assert.equal(await clearing, true, 'the save may use the space freed');
    assert.deepEqual(db.names(), [INDEX]);
});

test('a clear that cannot read the index keeps the headers and frees nothing', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (part: string) =>
        store.write('a', part, 'account', entry(named(2, part)));
    assert.equal(await save('vod'), true);
    assert.equal(await save('series'), true);
    db.failRequest = (operation, database) =>
        database === INDEX && operation.startsWith('getAll');
    assert.equal(await store.clear(), false);
    assert.equal(db.keys('headers').length, 2, 'the lists stay readable');
    assert.equal(lists(db).length, 2);
    db.failRequest = undefined;
    assert.equal(await store.clear(), true);
    assert.deepEqual(lists(db), []);
});

test('a TV too full to change the index still deletes the stored lists', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const save = (part: string) =>
        store.write('a', part, 'account', entry(named(2, part)));
    assert.equal(await save('vod'), true);
    assert.equal(await save('series'), true);
    // Every change to the index fails for space.
    db.hold = (transaction) =>
        transaction.database === INDEX && transaction.mode === 'readwrite';
    let freed: boolean | undefined;
    void store.clear().then((answer) => (freed = answer));
    await until(() => {
        db.release(new DOMException('The disk is full.', 'QuotaExceededError'));
        return freed !== undefined;
    });
    assert.equal(freed, true, 'the space was freed');
    assert.deepEqual(lists(db), []);
});

test('a save the TV leaves while its header switches keeps the previous copy', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('source', 'vod', 'account', entry(named(3, 'Old'))),
        true
    );
    const kept = lists(db);
    // The switch waits for the header it replaces.
    db.holdRequest = (operation, _key, database) =>
        operation === 'get' && database === INDEX;
    const leaving = new AbortController();
    const saving = store.write(
        'source',
        'vod',
        'account',
        entry(named(2, 'New')),
        leaving.signal
    );
    await until(() => changingHeader(db));
    leaving.abort();
    db.holdRequest = undefined;
    db.deliverHeld();
    assert.equal(await saving, false);
    // Its own database goes before its note does.
    await until(
        () =>
            db.keys('lists').length === 1 &&
            db.transactions.every((done) => done.finished)
    );
    assert.deepEqual(lists(db), kept, 'the previous copy stays');
    assert.deepEqual(
        (await store.read('source', 'vod', 'account'))?.rows,
        named(3, 'Old')
    );
});

test('making room deletes no list of a source the TV opens meanwhile', async (t) => {
    const db = fakeIndexedDb(t);
    let quota = Infinity;
    storage(t, db, () => quota);
    const store = new IndexedDbCatalogStore();
    assert.equal(
        await store.write('opened', 'vod', 'account', entry(named(500, 'O'))),
        true
    );
    const kept = lists(db);
    quota = db.usage() / 0.85;
    // Deleting the other source's list waits for its header.
    db.holdRequest = (operation, _key, database) =>
        operation === 'get' && database === INDEX;
    const leaving = new AbortController();
    const saving = store.write(
        'left',
        'vod',
        'account',
        entry(named(500, 'L')),
        leaving.signal
    );
    await until(() => changingHeader(db));
    // The viewer opens the source whose list was about to go.
    leaving.abort();
    db.holdRequest = undefined;
    db.deliverHeld();
    assert.equal(await saving, false);
    await until(() => db.transactions.every((done) => done.finished));
    assert.deepEqual(lists(db), kept);
    assert.deepEqual(db.keys('headers'), [['opened', 'vod']]);
});
