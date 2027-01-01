import { restoreNightlyStorageNamespace } from './nightly-storage-fixture';
import { IndexedDbCatalogStore, MediaTracks } from '@iptvnator/tv/data-access';
import { setTvLanguage, tvLanguage } from '@iptvnator/tv/ui';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeIndexedDb } from './fake-idb';

test('nightly server client isolates the TV language and LG subtitle preferences', (t) => {
    const dom = new JSDOM('<video></video>', {
        url: 'https://tv.example.test',
    });
    const storage = dom.window.localStorage;
    const prefix = 'iptvnator-nightly-serverclient:';
    const language = 'iptvnator-tv-language';
    const subtitles = 'iptvnator.tv.subtitles';
    const ordinary = JSON.stringify({ on: true, language: 'fr' });
    storage.setItem(language, 'fr');
    storage.setItem(prefix + language, 'de');
    storage.setItem(subtitles, ordinary);
    for (const [name, value] of Object.entries({
        window: {
            localStorage: storage,
            location: { reload: () => undefined },
        },
        localStorage: storage,
    })) {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        });
    }
    const tracks = new MediaTracks(
        dom.window.document.querySelector('video')!,
        () => undefined
    );
    t.after(() => {
        tracks.dispose();
        dom.window.close();
    });
    assert.deepEqual([tvLanguage(), tracks.prefs.on], ['de', false]);
    setTvLanguage('es');
    tracks.setStyle({ size: 3 });
    assert.equal(storage.getItem(language), 'fr');
    assert.equal(storage.getItem(subtitles), ordinary);
    assert.equal(storage.getItem(prefix + language), 'es');
    assert.equal(
        JSON.parse(storage.getItem(prefix + subtitles)!).style.size,
        3
    );
});

test('nightly server-client cache eviction never removes other file-origin app databases', async (t) => {
    t.after(restoreNightlyStorageNamespace);
    const db = fakeIndexedDb(t, { listsDatabases: true });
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
