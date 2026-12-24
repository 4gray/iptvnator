import { sourceFromPlaylist } from '@iptvnator/shared/interfaces/source-definition';
import { requestSourceServer } from './source-api';
import { createRandomId, type Playlist } from '@iptvnator/shared/interfaces';

export async function readLocalSourcesForImport(): Promise<Playlist[]> {
    if (window.electron?.sourceSyncLocalSources)
        return window.electron.sourceSyncLocalSources();
    return readStandaloneStore([], (store) => store.getAll());
}

export async function countLocalSources(): Promise<number> {
    if (window.electron?.sourceSyncLocalCount)
        return window.electron.sourceSyncLocalCount();
    if (window.electron?.sourceSyncLocalSources)
        throw new Error('SOURCE_SYNC.REQUEST_FAILED');
    return readStandaloneStore(0, (store) => store.count());
}

function readStandaloneStore<T>(
    empty: T,
    query: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('iptvnator');
        request.onupgradeneeded = () => {
            request.transaction?.abort();
        };
        request.onerror = () =>
            request.error?.name === 'AbortError'
                ? resolve(empty)
                : reject(new Error('SOURCE_SYNC.IMPORT_FAILED'));
        request.onsuccess = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('playlists')) {
                db.close();
                resolve(empty);
                return;
            }
            const read = query(
                db.transaction('playlists', 'readonly').objectStore('playlists')
            );
            read.onsuccess = () => {
                db.close();
                resolve(read.result);
            };
            read.onerror = () => {
                db.close();
                reject(new Error('SOURCE_SYNC.IMPORT_FAILED'));
            };
        };
    });
}

export async function importLocalSources(playlists: Playlist[]): Promise<void> {
    for (const playlist of playlists) {
        const source = {
            ...sourceFromPlaylist(playlist),
            id: createRandomId(),
        };
        const response = await requestSourceServer({
            operation: 'create',
            id: source.id,
            source,
        });
        if (response.status >= 400)
            throw new Error('SOURCE_SYNC.IMPORT_FAILED');
    }
}
