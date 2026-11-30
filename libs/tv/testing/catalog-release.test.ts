import { test } from 'node:test';
import assert from 'node:assert/strict';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
    catalogFingerprint,
    IndexedDbCatalogStore,
    ResidentLists,
    type CatalogEntry,
    type CatalogStore,
} from '@iptvnator/tv/data-access';
import {
    first,
    movie,
    NOW,
    OLD,
    provider,
    settle,
    source,
} from './catalog-fixtures';
import { fakeIndexedDb, type FakeTransaction } from './fake-idb';

v8.setFlagsFromString('--expose_gc');
const gc = vm.runInNewContext('gc') as () => void;

/** Remembers, weakly, the rows each write was given, and its answer. */
class WatchedStore extends IndexedDbCatalogStore {
    given: WeakRef<object>[] = [];
    answers: Promise<boolean>[] = [];
    override write(
        sourceId: string,
        part: string,
        fingerprint: string,
        entry: CatalogEntry,
        abandoned?: AbortSignal
    ) {
        this.given.push(new WeakRef(entry.rows));
        const answer = super.write(
            sourceId,
            part,
            fingerprint,
            entry,
            abandoned
        );
        this.answers.push(answer);
        return answer;
    }
}

const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
/** True once only weak references reach the target. */
const freed = async (ref: WeakRef<object>) => {
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    return ref.deref() === undefined;
};
const soon = <T>(answer: Promise<T>) =>
    Promise.race([answer, settle().then(() => 'still waiting')]);

const films = (count: number, name = 'Film') =>
    Array.from({ length: count }, (_, i) => movie(`${name} ${i}`, i + 1));
const isList = (database: string) => database.startsWith('iptvnator-tv-list-');
/** Work in a list's own database, not in the index naming the lists. */
const inList = (transaction: FakeTransaction) => isList(transaction.database);

for (const [count, step] of [
    [25000, 'a chunk'],
    [5000, 'its last chunk'],
] as const)
    test(`leaving a source while ${step} is written frees the list; the save writes no more`, async (t) => {
        const db = fakeIndexedDb(t);
        const store = new WatchedStore();
        const resident = new ResidentLists();
        // A slow TV disk: every list write stays open until the test lets it end.
        db.hold = (transaction) =>
            transaction.mode === 'readwrite' && inList(transaction);
        await (async () => {
            const { client } = provider(
                store,
                async () => films(count),
                resident
            );
            await first(client);
            client.dispose();
        })();
        await until(() => db.held.length === 1);
        assert.deepEqual(db.held[0].operations, ['put'], 'a chunk is written');
        const rows = store.given[0];
        assert.ok(rows?.deref(), 'the save still needs the list');
        // The viewer opens another source, whose lists may build at once.
        resident.claim('next', 'next-account');
        assert.equal(await soon(store.answers[0]), false, 'answered at once');
        assert.equal(
            await freed(rows),
            true,
            'freed while its chunk is written'
        );
        let deleted!: () => void;
        db.deleting = new Promise<void>((resolve) => (deleted = resolve));
        db.release();
        await until(() => db.deletions.some(isList));
        assert.equal(
            await freed(rows),
            true,
            'and while what it wrote is deleted'
        );
        deleted();
        await until(
            () =>
                !db.names().some(isList) &&
                db.transactions.every((done) => done.finished)
        );
        assert.deepEqual(
            db.names(),
            ['iptvnator-tv-lists'],
            'the written records go with their database'
        );
        assert.deepEqual(db.keys('headers'), [], 'no list is named');
        assert.deepEqual(db.keys('lists'), [], 'nor noted');
    });

/** Keeps a stored list to read once and saves nothing until the TV leaves. */
class SlowStore implements CatalogStore {
    given: WeakRef<object>[] = [];
    constructor(private stored?: CatalogEntry) {}
    async read() {
        const stored = this.stored;
        this.stored = undefined;
        return stored;
    }
    write(
        _sourceId: string,
        _part: string,
        _fingerprint: string,
        entry: CatalogEntry,
        abandoned?: AbortSignal
    ) {
        this.given.push(new WeakRef(entry.rows));
        return new Promise<boolean>((resolve) =>
            abandoned?.addEventListener('abort', () => resolve(false))
        );
    }
    async prune() {
        return undefined;
    }
}

test('leaving a source frees a refreshed list before its refresh resumes', async () => {
    const resident = new ResidentLists();
    const store = new SlowStore({ rows: films(1, 'Old'), savedAt: OLD });
    await (async () => {
        const { client } = provider(
            store,
            async () => films(5000, 'New'),
            resident
        );
        await first(client);
        await until(() => store.given.length === 1);
        client.dispose();
    })();
    assert.ok(store.given[0].deref(), 'the refreshed list is being saved');
    await settle();
    const rows = store.given[0];
    // A server-library M3U can build its list in the same task as the switch.
    resident.claim('next', 'next-account');
    gc();
    assert.equal(rows.deref(), undefined);
});

/** After its first record, a read waits for the rest. */
const afterFirstRecord = (operation: string, key: unknown, database: string) =>
    operation === 'get' && isList(database) && Number(key) >= 1;

for (const [step, holdRequest] of [
    ['its first record', afterFirstRecord],
    ['the whole list', undefined],
] as const)
    test(`a provider that closes after reading ${step} stops the read and lets the rows go at once`, async (t) => {
        const db = fakeIndexedDb(t);
        const store = new IndexedDbCatalogStore();
        // Each stored row holds an object, which the rows read from it share.
        const stored = films(25000).map((row, i) => ({ ...row, art: { i } }));
        assert.equal(
            await store.write(source.id, 'vod', catalogFingerprint(source), {
                rows: stored,
                savedAt: NOW,
            }),
            true
        );
        // The app starts again on that source and reads the list from the TV.
        db.holdRequest = holdRequest;
        db.hold = (transaction) =>
            transaction.mode === 'readonly' && inList(transaction);
        const { client } = provider(store, async () => films(25000));
        const page = first(client).then(
            () => 'shown',
            () => 'cancelled'
        );
        await until(() =>
            holdRequest ? db.readRows.length === 1 : db.held.length === 1
        );
        const reading = db.transactions.find(
            (open) => !open.finished && inList(open)
        );
        assert.equal(db.readRows.length, holdRequest ? 1 : 3);
        // The viewer opens another source before the read finished, whose
        // lists may build before the abort event arrives.
        client.dispose();
        assert.equal(reading?.aborted, true, 'the read stops');
        gc();
        assert.ok(
            db.readRows.every((row) => row.deref() === undefined),
            'what was read is freed at once'
        );
        assert.equal(await page, 'cancelled');
    });

test('a save abandoned at a quota error does not keep that list from later saves', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new IndexedDbCatalogStore();
    const entry = () => ({ rows: films(10), savedAt: NOW });
    db.hold = (transaction) =>
        transaction.mode === 'readwrite' && inList(transaction);
    const leaving = new AbortController();
    const left = store.write(
        'source',
        'movies',
        'account',
        entry(),
        leaving.signal
    );
    await until(() => db.held.length === 1);
    // The TV leaves the source, then returns and saves the list again.
    leaving.abort();
    const back = store.write('source', 'movies', 'account', entry());
    db.hold = undefined;
    db.release(new DOMException('The disk is full.', 'QuotaExceededError'));
    assert.equal(await left, false);
    assert.equal(await back, true);
    assert.equal(
        await store.write('source', 'movies', 'account', entry()),
        true,
        'later saves of the list still reach the TV'
    );
});

test('a list that met a full TV is saved once every list was deleted meanwhile', async (t) => {
    fakeIndexedDb(t);
    let usage = 95;
    let measures = 0;
    let measured!: () => void;
    const second = new Promise<void>((resolve) => (measured = resolve));
    Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
            async estimate() {
                // The write waits on its second look at the space.
                if (++measures === 2) await second;
                return { usage, quota: 100 };
            },
        },
    });
    t.after(() => {
        Reflect.deleteProperty(navigator, 'storage');
    });
    const store = new IndexedDbCatalogStore();
    const entry = () => ({ rows: films(10), savedAt: NOW });
    const first = store.write('source', 'movies', 'account', entry());
    await until(() => measures === 2);
    // A user-data save finds the TV full and every list is deleted.
    const clearing = store.clear();
    measured();
    assert.equal(await first, false, 'the write measured a full TV');
    assert.equal(await clearing, true);
    usage = 0;
    assert.equal(
        await store.write('source', 'movies', 'account', entry()),
        true,
        'the freed space is used'
    );
});

test('a list measured while every list is still being deleted is saved once the deletion ends', async (t) => {
    const db = fakeIndexedDb(t);
    let usage = 0;
    Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: { estimate: async () => ({ usage, quota: 100 }) },
    });
    t.after(() => {
        Reflect.deleteProperty(navigator, 'storage');
    });
    const store = new IndexedDbCatalogStore();
    const entry = () => ({ rows: films(10), savedAt: NOW });
    // Another list of the source is stored, whose deletion takes a while.
    assert.equal(
        await store.write('source', 'series', 'account', entry()),
        true
    );
    usage = 95;
    let deleted!: () => void;
    db.deleting = new Promise<void>((resolve) => (deleted = resolve));
    const clearing = store.clear();
    // A queued save starts while the old lists still count.
    assert.equal(
        await store.write('source', 'movies', 'account', entry()),
        false,
        'the write meets the deletion and keeps nothing'
    );
    usage = 0;
    deleted();
    assert.equal(await clearing, true);
    assert.equal(
        await store.write('source', 'movies', 'account', entry()),
        true,
        'the freed space is used'
    );
});
