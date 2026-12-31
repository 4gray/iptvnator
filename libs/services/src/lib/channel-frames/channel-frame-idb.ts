/** One stored cover frame. The blob is a small WebP. */
export interface ChannelFrameRecord {
    readonly key: string;
    readonly playlistId: string;
    readonly title: string;
    /** Epoch milliseconds. */
    readonly capturedAt: number;
    readonly score: number;
    readonly bytes: number;
    readonly blob: Blob;
}

import { sourceProfileName } from '../source-sync/source-connection';

const DATABASE = 'iptvnator-channel-frames';

/** One database per connected server, like the other browser caches. */
export function channelFrameDatabaseName(): string {
    const profile = sourceProfileName();
    return profile === 'iptvnator' ? DATABASE : `${DATABASE}:${profile}`;
}
const STORE = 'frames';

/**
 * Raw IndexedDB access for channel frames. The same store serves Electron
 * (Chromium keeps it under the app's user data folder) and the PWA, so the
 * frames need no IPC and no main-process code.
 */
export class ChannelFrameIdb {
    private database: Promise<IDBDatabase> | null = null;

    readAll(): Promise<ChannelFrameRecord[]> {
        return this.run('readonly', (store) => store.getAll()).then(
            (rows) => (Array.isArray(rows) ? rows : []) as ChannelFrameRecord[]
        );
    }

    put(record: ChannelFrameRecord): Promise<void> {
        return this.run('readwrite', (store) => store.put(record)).then(
            () => undefined
        );
    }

    delete(keys: readonly string[]): Promise<void> {
        if (keys.length === 0) return Promise.resolve();
        return this.run('readwrite', (store) => {
            let last: IDBRequest | null = null;
            for (const key of keys) last = store.delete(key);
            return last as IDBRequest;
        }).then(() => undefined);
    }

    clear(): Promise<void> {
        return this.run('readwrite', (store) => store.clear()).then(
            () => undefined
        );
    }

    private open(): Promise<IDBDatabase> {
        if (typeof indexedDB === 'undefined') {
            return Promise.reject(new Error('IndexedDB is not available'));
        }
        this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(channelFrameDatabaseName(), 1);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(STORE)) {
                    request.result.createObjectStore(STORE, { keyPath: 'key' });
                }
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => {
                    db.close();
                    this.database = null;
                };
                resolve(db);
            };
        }).catch((error) => {
            this.database = null;
            throw error;
        });
        return this.database;
    }

    private async run<T>(
        mode: IDBTransactionMode,
        operation: (store: IDBObjectStore) => IDBRequest<T>
    ): Promise<T> {
        const db = await this.open();
        return new Promise<T>((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const request = operation(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(request.result);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    }
}
