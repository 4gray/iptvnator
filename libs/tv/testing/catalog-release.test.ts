import { test } from 'node:test';
import assert from 'node:assert/strict';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
    IndexedDbCatalogStore,
    ResidentLists,
    type CatalogEntry,
} from '@iptvnator/tv/data-access';
import { first, movie, provider, settle } from './catalog-fixtures';
import { fakeIndexedDb } from './fake-idb';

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

test('leaving a source frees a list its save is still writing, and the save still cleans up', async (t) => {
    const db = fakeIndexedDb(t);
    const store = new WatchedStore();
    const resident = new ResidentLists();
    // A slow TV disk: every list write stays open until the test lets it end.
    db.hold = (transaction) => transaction.mode === 'readwrite';
    await (async () => {
        const { client } = provider(
            store,
            async () =>
                Array.from({ length: 25000 }, (_, i) =>
                    movie(`Film ${i}`, i + 1)
                ),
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
    assert.equal(await freed(rows), true, 'freed while its chunk is written');
    db.release();
    await until(() => db.held.length === 1);
    assert.deepEqual(db.held[0].operations, ['delete'], 'its cleanup');
    assert.equal(await freed(rows), true);
    db.release();
    await until(() => db.transactions.every((done) => done.finished));
    assert.deepEqual(db.keys('chunks'), [], 'the written chunk is removed');
    assert.deepEqual(db.keys('headers'), [], 'and no list is named');
});
