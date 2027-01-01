import { tvStorageKey } from '@iptvnator/tv/util';
import type { CatalogEntry } from './catalog-cache';
import {
    deleteDatabaseNamed,
    isListDatabase,
    listDatabase,
    PendingRows,
    readChunks,
    settled,
    writeChunks,
} from './catalog-chunks';

/** The saved lists' headers, and every list database that may exist. */
const DATABASE = tvStorageKey('iptvnator-tv-lists');
/** Lists saved before they had databases of their own; deleted whole, which frees the space at once. */
const LEGACY = tvStorageKey('iptvnator-tv-catalogs');
const VERSION = 1;
const STORES = ['headers', 'lists'];

/** One saved list; its records live in the list database of its generation. */
export interface ListHeader {
    sourceId: string;
    part: string;
    fingerprint: string;
    savedAt: number;
    generation: string;
    chunks: number;
    rows: number;
}

function isHeader(value: unknown): value is ListHeader {
    const header = value as ListHeader | undefined;
    return (
        !!header &&
        typeof header.sourceId === 'string' &&
        typeof header.part === 'string' &&
        typeof header.fingerprint === 'string' &&
        typeof header.generation === 'string' &&
        typeof header.savedAt === 'number' &&
        typeof header.rows === 'number' &&
        Number.isInteger(header.chunks) &&
        header.chunks >= 0
    );
}

function requested<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Usage as the browser reports it; on Chromium 68 deleted records count until compaction. */
export async function usageShare() {
    try {
        const estimate = await navigator.storage?.estimate?.();
        return estimate?.quota ? (estimate.usage ?? 0) / estimate.quota : 0;
    } catch {
        return 0;
    }
}

export function openCatalogDatabase(closed: () => void) {
    return new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DATABASE, VERSION);
        request.onupgradeneeded = () => {
            STORES.forEach((name) => {
                if (!request.result.objectStoreNames.contains(name))
                    request.result.createObjectStore(name);
            });
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = db.onclose = () => {
                db.close();
                closed();
            };
            resolve(db);
        };
        request.onerror = () =>
            reject(request.error ?? new Error('Stored lists failed.'));
        request.onblocked = () =>
            reject(new Error('Stored lists are open in another window.'));
    });
}

export const deleteLegacyLists = () => deleteDatabaseNamed(LEGACY);

/** List databases the browser reports, where it can (not Chromium 68). */
async function reportedListDatabases() {
    try {
        if (typeof indexedDB.databases !== 'function') return [];
        return (await indexedDB.databases())
            .map((database) => database.name)
            .filter(isListDatabase);
    } catch {
        return [];
    }
}

const notedGenerations = async (db: IDBDatabase) =>
    (
        await requested(
            db
                .transaction('lists', 'readonly')
                .objectStore('lists')
                .getAllKeys()
        )
    ).map(String);

/** Notes a list database before it exists, so pruning finds it after an interruption. */
async function note(db: IDBDatabase, generation: string, header: object) {
    const transaction = db.transaction('lists', 'readwrite');
    transaction.objectStore('lists').put(header, generation);
    await settled(transaction);
}

/** Deletes a list database, then its note; one still being deleted keeps the note for the next prune. */
async function drop(db: IDBDatabase, generation: string) {
    if ((await deleteDatabaseNamed(listDatabase(generation))) === 'failed')
        return;
    const transaction = db.transaction('lists', 'readwrite');
    transaction.objectStore('lists').delete(generation);
    await settled(transaction);
}

/**
 * Puts `next` as a list's header, or deletes the header, in one transaction
 * and answers the generation it named. `allowed` runs just before the change
 * and stops it by throwing: the TV may have left the source, or every list
 * been deleted, while the transaction waited.
 */
async function changeHeader(
    db: IDBDatabase,
    key: [string, string],
    allowed: () => void,
    next?: ListHeader
) {
    allowed();
    const transaction = db.transaction('headers', 'readwrite');
    const headers = transaction.objectStore('headers');
    const old = headers.get(key);
    let previous: string | undefined;
    let refused: unknown;
    old.onsuccess = () => {
        try {
            allowed();
        } catch (error) {
            refused = error;
            transaction.abort();
            return;
        }
        if (isHeader(old.result)) previous = old.result.generation;
        if (next) headers.put(next, key);
        else headers.delete(key);
    };
    await settled(transaction).catch((error: unknown) => {
        throw refused ?? error;
    });
    return previous;
}

/**
 * Reads a saved list. Aborting `signal` stops the read, so nothing is built
 * for a source the TV left.
 */
export async function readList(
    db: IDBDatabase,
    sourceId: string,
    part: string,
    fingerprint: string,
    signal?: AbortSignal
): Promise<CatalogEntry | undefined> {
    const header: unknown = await requested(
        db
            .transaction('headers', 'readonly')
            .objectStore('headers')
            .get([sourceId, part])
    );
    if (!isHeader(header) || header.fingerprint !== fingerprint)
        return undefined;
    const rows = await readChunks(
        header.generation,
        header.chunks,
        header.rows,
        signal
    );
    return rows ? { rows, savedAt: header.savedAt } : undefined;
}

/**
 * Writes the rows into a new list database while `room` allows, then switches
 * the header to it and deletes the previous copy's database. `current` throws
 * when the write may no longer take effect, which stops it before the switch.
 */
export async function writeList(
    db: IDBDatabase,
    saved: Omit<ListHeader, 'generation' | 'chunks' | 'rows'>,
    pending: PendingRows,
    room: () => Promise<boolean>,
    current: () => void = () => undefined
) {
    const { sourceId, part } = saved;
    const generation =
        saved.savedAt.toString(36) + Math.random().toString(36).slice(2, 8);
    await note(db, generation, { sourceId, part });
    try {
        await writeChunks(generation, pending, room);
        const header: ListHeader = {
            ...saved,
            generation,
            chunks: pending.chunks,
            rows: pending.length,
        };
        // Switching deletes the previous copy, which a source the TV left keeps.
        const previous = await changeHeader(
            db,
            [sourceId, part],
            () => {
                pending.stay();
                current();
            },
            header
        );
        if (previous && previous !== generation)
            await drop(db, previous).catch(() => undefined);
    } catch (error) {
        await drop(db, generation).catch(() => undefined);
        throw error;
    }
}

/** Deletes a list, unless `stay` throws just before the header goes. */
export async function removeList(
    db: IDBDatabase,
    sourceId: string,
    part: string,
    stay: () => void = () => undefined
) {
    const generation = await changeHeader(db, [sourceId, part], stay);
    if (generation) await drop(db, generation);
}

export async function listHeaders(db: IDBDatabase) {
    const values = await requested(
        db.transaction('headers', 'readonly').objectStore('headers').getAll()
    );
    return values.filter(isHeader);
}

/** Deletes list databases no saved header names, such as those of interrupted writes. */
export async function removeOrphans(db: IDBDatabase, live: Set<string>) {
    for (const generation of await notedGenerations(db))
        if (!live.has(generation)) await drop(db, generation);
    const kept = new Set([...live].map(listDatabase));
    for (const name of await reportedListDatabases())
        if (!kept.has(name)) await deleteDatabaseNamed(name);
}

/** Runs `change` on one store of the index in a transaction of its own. */
async function updateIndex(
    db: IDBDatabase,
    store: 'headers' | 'lists',
    change: (records: IDBObjectStore) => void
) {
    const transaction = db.transaction(store, 'readwrite');
    change(transaction.objectStore(store));
    await settled(transaction);
}

/**
 * Deletes every stored list. Freeing the space needs no index write, so a
 * TV too full for one still frees it. The index stays: it keeps noting a
 * database whose deletion did not finish, and one a write in progress may
 * still create, so a later prune deletes it. Answers whether it deleted any
 * database that existed, so a save that met a full TV may try once more.
 */
export async function deleteStoredLists(db?: IDBDatabase) {
    const index =
        db ??
        (await openCatalogDatabase(() => undefined).catch(() => undefined));
    const named = new Set<string>();
    const noted = new Set<string>();
    if (index) {
        const headers = await listHeaders(index).catch(() => undefined);
        const notes = await notedGenerations(index).catch(() => undefined);
        headers?.forEach((header) => named.add(header.generation));
        notes?.forEach((generation) => noted.add(generation));
        // From here on no header names a list, where the TV can still write.
        // Headers stay when neither read says which lists go.
        if (headers || notes)
            await updateIndex(index, 'headers', (store) => store.clear()).catch(
                () => undefined
            );
    }
    let removed = 0;
    const finished: string[] = [];
    for (const generation of new Set([...named, ...noted])) {
        const outcome = await deleteDatabaseNamed(listDatabase(generation));
        if (outcome === 'removed') removed++;
        // A write in progress forgets its own note.
        if (outcome !== 'failed' && named.has(generation))
            finished.push(generation);
    }
    if (index && finished.length)
        await updateIndex(index, 'lists', (lists) =>
            finished.forEach((generation) => lists.delete(generation))
        ).catch(() => undefined);
    const known = new Set([...named, ...noted].map(listDatabase));
    for (const name of await reportedListDatabases())
        if (!known.has(name) && (await deleteDatabaseNamed(name)) === 'removed')
            removed++;
    if ((await deleteLegacyLists()) === 'removed') removed++;
    if (!db) index?.close();
    return removed > 0;
}
