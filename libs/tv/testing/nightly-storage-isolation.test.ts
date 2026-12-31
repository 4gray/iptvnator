import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeIndexedDb } from './fake-idb';

test('nightly server-client cache eviction never removes other file-origin app databases', async (t) => {
    const scope = globalThis as Record<string, unknown>;
    const name = '__TV_NIGHTLY_STORAGE_NAMESPACE__';
    const previous = Object.getOwnPropertyDescriptor(scope, name);
    Object.defineProperty(scope, name, {
        configurable: true,
        value: 'iptvnator-nightly-serverclient:',
    });
    t.after(() =>
        previous
            ? Object.defineProperty(scope, name, previous)
            : Reflect.deleteProperty(scope, name)
    );
    const db = fakeIndexedDb(t, { listsDatabases: true });
    // Load only after selecting the simulated build's namespace.
    const { IndexedDbCatalogStore } = await import('@iptvnator/tv/data-access');
    const create = (database: string) =>
        new Promise<void>((resolve) => {
            const request = indexedDB.open(database, 1);
            request.onupgradeneeded = () =>
                request.result.createObjectStore('chunks');
            request.onsuccess = () => {
                request.result.close();
                resolve();
            };
        });
    const foreign = [
        'iptvnator-tv-list-stable',
        'iptvnator-tv-catalogs',
        'iptvnator-tv-user-data',
        'iptvnator-fresh-client-v1:iptvnator-tv-list-private',
    ];
    const own = 'iptvnator-nightly-serverclient:iptvnator-tv-list-orphan';
    for (const database of [...foreign, own]) await create(database);
    const store = new IndexedDbCatalogStore();
    await store.clear();
    assert.equal(db.names().includes(own), false);
    assert.ok(foreign.every((database) => db.names().includes(database)));
    assert.ok(foreign.every((database) => !db.deletions.includes(database)));
});
