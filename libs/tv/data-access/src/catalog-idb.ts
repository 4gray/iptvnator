import type { CatalogEntry } from './catalog-cache';

type Row = Record<string, unknown>;
const DATABASE = 'iptvnator-tv-catalogs';
const VERSION = 1;
const STORES = ['headers', 'chunks'];
/** Small records keep each write and its memory bounded on Chromium 68 TVs. */
const CHUNK_ROWS = 10000;
/** Lists can be downloaded again, so writes need not wait for the disk. */
const RELAXED = { durability: 'relaxed' } as IDBTransactionOptions;

/** One saved list; its rows live in `chunks` records keyed [source, part, generation, index]. */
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

function settled(transaction: IDBTransaction) {
    return new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = transaction.onabort = () =>
            reject(transaction.error ?? new Error('Stored lists failed.'));
    });
}

function requested<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Usage as the browser reports it: compressed, but deleted data counts until compaction. */
export async function usageShare() {
    try {
        const estimate = await navigator.storage?.estimate?.();
        return estimate?.quota ? (estimate.usage ?? 0) / estimate.quota : 0;
    } catch {
        return 0;
    }
}

export const chunkOwner = (key: unknown[]) => JSON.stringify(key.slice(0, 3));

/**
 * Deletes every stored list. Chromium 68 frees deleted records' space only at
 * a later compaction, but a deleted database's at once; the app's connection
 * closes on the version change this sends.
 */
export function deleteCatalogDatabase() {
    return new Promise<boolean>((resolve) => {
        const request = indexedDB.deleteDatabase(DATABASE);
        const timer = setTimeout(() => resolve(false), 5000);
        request.onsuccess = () => {
            clearTimeout(timer);
            resolve(true);
        };
        request.onerror = () => {
            clearTimeout(timer);
            resolve(false);
        };
    });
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

const cancelled = () => new DOMException('The provider closed.', 'AbortError');

/**
 * Reads a saved list. Aborting `signal` stops the read, so nothing is built
 * for a source the TV left.
 */
export function readList(
    db: IDBDatabase,
    sourceId: string,
    part: string,
    fingerprint: string,
    signal?: AbortSignal
) {
    return new Promise<CatalogEntry | undefined>((resolve, reject) => {
        if (signal?.aborted) {
            reject(cancelled());
            return;
        }
        const transaction = db.transaction(STORES, 'readonly');
        let entry: CatalogEntry | undefined;
        /** Records read so far; only this holds them until the list is built. */
        let chunks: unknown[] | undefined;
        const stop = () => {
            // What was read goes now: the abort event, after which the
            // transaction lets its requests go, arrives only in a later task,
            // while the next source may build its lists at once.
            chunks = undefined;
            entry = undefined;
            try {
                transaction.abort();
            } catch {
                // The read already finished.
            }
        };
        signal?.addEventListener('abort', stop);
        const head = transaction.objectStore('headers').get([sourceId, part]);
        head.onsuccess = () => {
            const header = head.result as unknown;
            if (!isHeader(header) || header.fingerprint !== fingerprint) return;
            chunks = new Array(header.chunks);
            let pending = header.chunks;
            const finish = () => {
                const read = chunks;
                chunks = undefined;
                if (!read) return;
                const rows: Row[] = [];
                for (const chunk of read) {
                    if (!Array.isArray(chunk)) return;
                    for (const row of chunk) rows.push(row as Row);
                }
                if (rows.length === header.rows)
                    entry = { rows, savedAt: header.savedAt };
            };
            if (!pending) finish();
            // Separate requests let input events run between large chunks.
            for (let index = 0; index < header.chunks; index++) {
                const request = transaction
                    .objectStore('chunks')
                    .get([sourceId, part, header.generation, index]);
                request.onsuccess = () => {
                    if (!chunks) return;
                    chunks[index] = request.result;
                    if (!--pending) finish();
                };
            }
        };
        transaction.oncomplete = () => {
            signal?.removeEventListener('abort', stop);
            resolve(entry);
        };
        transaction.onerror = transaction.onabort = () => {
            signal?.removeEventListener('abort', stop);
            reject(
                transaction.error ??
                    (signal?.aborted
                        ? cancelled()
                        : new Error('Stored lists failed.'))
            );
        };
    });
}

/** Chunk ranges of a list except one generation. */
const otherGenerations = (
    sourceId: string,
    part: string,
    generation: string
) => [
    IDBKeyRange.bound(
        [sourceId, part],
        [sourceId, part, generation],
        false,
        true
    ),
    IDBKeyRange.bound(
        [sourceId, part, generation, []],
        [sourceId, part, []],
        true
    ),
];

/**
 * The rows a write still has to store. Only this holds them during the write,
 * so a write for a source the TV left lets them go at once, also while a
 * chunk or the cleanup is still being written.
 */
export class PendingRows {
    readonly length: number;
    private rows?: Row[];
    constructor(rows: Row[]) {
        this.rows = rows;
        this.length = rows.length;
    }
    release() {
        this.rows = undefined;
    }
    /** Fails once the rows were let go: the TV left their source. */
    stay() {
        if (!this.rows)
            throw new DOMException('The source changed.', 'AbortError');
    }
    /** A copy of one record's rows; fails once the rows were let go. */
    chunk(index: number) {
        const rows = this.rows;
        if (!rows) throw new DOMException('The source changed.', 'AbortError');
        return rows.slice(index * CHUNK_ROWS, (index + 1) * CHUNK_ROWS);
    }
}

/**
 * Writes chunks one transaction at a time while `room` allows, then switches
 * the header to them and drops the previous copy atomically.
 */
export async function writeList(
    db: IDBDatabase,
    saved: Omit<ListHeader, 'generation' | 'chunks' | 'rows'>,
    pending: PendingRows,
    room: () => Promise<boolean>
) {
    const { sourceId, part } = saved;
    const generation =
        saved.savedAt.toString(36) + Math.random().toString(36).slice(2, 8);
    const count = Math.ceil(pending.length / CHUNK_ROWS);
    try {
        for (let index = 0; index < count; index++) {
            if (!(await room()))
                throw new DOMException(
                    'Too little space for stored lists.',
                    'QuotaExceededError'
                );
            const transaction = db.transaction('chunks', 'readwrite', RELAXED);
            transaction
                .objectStore('chunks')
                .put(pending.chunk(index), [sourceId, part, generation, index]);
            await settled(transaction);
        }
        // The header switch deletes the previous copy, which a source the TV
        // left keeps.
        pending.stay();
        const transaction = db.transaction(STORES, 'readwrite');
        const header: ListHeader = {
            ...saved,
            generation,
            chunks: count,
            rows: pending.length,
        };
        transaction.objectStore('headers').put(header, [sourceId, part]);
        otherGenerations(sourceId, part, generation).forEach((range) =>
            transaction.objectStore('chunks').delete(range)
        );
        await settled(transaction);
    } catch (error) {
        const transaction = db.transaction('chunks', 'readwrite');
        transaction
            .objectStore('chunks')
            .delete(
                IDBKeyRange.bound(
                    [sourceId, part, generation],
                    [sourceId, part, generation, []]
                )
            );
        await settled(transaction).catch(() => undefined);
        throw error;
    }
}

export function removeList(db: IDBDatabase, sourceId: string, part: string) {
    const transaction = db.transaction(STORES, 'readwrite');
    transaction.objectStore('headers').delete([sourceId, part]);
    transaction
        .objectStore('chunks')
        .delete(IDBKeyRange.bound([sourceId, part], [sourceId, part, []]));
    return settled(transaction);
}

export async function listHeaders(db: IDBDatabase) {
    const values = await requested(
        db.transaction('headers', 'readonly').objectStore('headers').getAll()
    );
    return values.filter(isHeader);
}

/** Deletes chunks whose list no saved header names. */
export async function removeOrphans(db: IDBDatabase, live: Set<string>) {
    const keys = await requested(
        db.transaction('chunks', 'readonly').objectStore('chunks').getAllKeys()
    );
    const orphans = keys.filter(
        (key) => !Array.isArray(key) || !live.has(chunkOwner(key))
    );
    if (!orphans.length) return;
    const transaction = db.transaction('chunks', 'readwrite');
    orphans.forEach((key) => transaction.objectStore('chunks').delete(key));
    await settled(transaction);
}
