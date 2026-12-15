import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { NOW, settle } from './catalog-fixtures';
import type { FakeIndexedDb, FakeTransaction } from './fake-idb';

type Row = Record<string, unknown>;
export const INDEX = 'iptvnator-tv-lists';
export const PREFIX = 'iptvnator-tv-list-';
export const isList = (name: string) => name.startsWith(PREFIX);
/** Work in a list's own database, not in the index naming the lists. */
export const inList = (transaction: FakeTransaction) =>
    isList(transaction.database);
export const lists = (db: FakeIndexedDb) => db.names().filter(isList);
export const entry = (rows: Row[]) => ({ rows, savedAt: NOW });
export const named = (count: number, label: string) =>
    Array.from({ length: count }, (_, i) => ({
        stream_id: i + 1,
        name: `${label} ${i}`,
    }));
export const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
/** Reports the space the databases use, against `quota()`. */
export function storage(
    t: TestContext,
    db: FakeIndexedDb,
    quota: () => number
) {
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
export const create = (name: string, store: string) =>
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
