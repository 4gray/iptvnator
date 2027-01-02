import { tvStorageKey } from '@iptvnator/tv/util';
type Row = Record<string, unknown>;

/**
 * Each saved list generation lives in a database of its own: deleting it frees
 * the space at once, also on Chromium 68 (webOS 5), where deleted records keep
 * counting toward the origin's quota until a later compaction.
 */
const PREFIX = tvStorageKey('iptvnator-tv-list-');
const STORE = 'chunks';
/** Small records keep each write and its memory bounded on Chromium 68 TVs. */
const CHUNK_ROWS = 10000;
/** Lists can be downloaded again, so writes need not wait for the disk. */
const RELAXED = { durability: 'relaxed' } as IDBTransactionOptions;
const own = Object.prototype.hasOwnProperty;

export const listDatabase = (generation: string) => PREFIX + generation;
export const isListDatabase = (name: unknown): name is string =>
    typeof name === 'string' && name.startsWith(PREFIX);

export function settled(transaction: IDBTransaction) {
    return new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = transaction.onabort = () =>
            reject(transaction.error ?? new Error('Stored lists failed.'));
    });
}

/**
 * Deletes a database: `removed` when it existed, `absent` when it did not, and
 * `failed` when the deletion failed or still waits after five seconds (it then
 * completes later).
 */
export function deleteDatabaseNamed(name: string) {
    return new Promise<'removed' | 'absent' | 'failed'>((resolve) => {
        const request = indexedDB.deleteDatabase(name);
        const timer = setTimeout(() => resolve('failed'), 5000);
        request.onsuccess = (event) => {
            clearTimeout(timer);
            resolve(
                (event as IDBVersionChangeEvent).oldVersion > 0
                    ? 'removed'
                    : 'absent'
            );
        };
        request.onerror = () => {
            clearTimeout(timer);
            resolve('failed');
        };
    });
}

/** One record: field names once, then each row's values in that order; `undefined` marks a missing field. */
interface Columns {
    keys: string[];
    values: unknown[][];
}

/** Field names stored once per record instead of once per row: about a third less to store. */
function toColumns(rows: Row[]): Columns {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const row of rows)
        for (const key of Object.keys(row))
            if (key !== '__proto__' && !seen.has(key)) {
                seen.add(key);
                keys.push(key);
            }
    // A row without a field reads none, not one its prototype has, such as `constructor`.
    return {
        keys,
        values: rows.map((row) =>
            keys.map((key) => (own.call(row, key) ? row[key] : undefined))
        ),
    };
}

function fromColumns(record: unknown): Row[] | undefined {
    const { keys, values } = (record ?? {}) as Partial<Columns>;
    if (
        !Array.isArray(keys) ||
        !Array.isArray(values) ||
        keys.some((key) => typeof key !== 'string' || key === '__proto__')
    )
        return undefined;
    const rows: Row[] = new Array(values.length);
    for (let index = 0; index < values.length; index++) {
        const value = values[index];
        if (!Array.isArray(value)) return undefined;
        const row: Row = {};
        for (let field = 0; field < keys.length; field++)
            if (value[field] !== undefined) row[keys[field]] = value[field];
        rows[index] = row;
    }
    return rows;
}

/**
 * The rows a write still has to store. Only this holds them during the write,
 * so a write for a source the TV left lets them go at once, also while a
 * record or the cleanup is still being written.
 */
export class PendingRows {
    readonly length: number;
    readonly chunks: number;
    private rows?: Row[];
    constructor(rows: Row[]) {
        this.rows = rows;
        this.length = rows.length;
        this.chunks = Math.ceil(rows.length / CHUNK_ROWS);
    }
    release() {
        this.rows = undefined;
    }
    /** Fails once the rows were let go: the TV left their source. */
    stay() {
        if (!this.rows)
            throw new DOMException('The source changed.', 'AbortError');
    }
    /** One record's rows; fails once the rows were let go. */
    chunk(index: number) {
        const rows = this.rows;
        if (!rows) throw new DOMException('The source changed.', 'AbortError');
        return toColumns(
            rows.slice(index * CHUNK_ROWS, (index + 1) * CHUNK_ROWS)
        );
    }
}

/** Opens a list's database; without `create`, a missing one stays missing. */
function openList(generation: string, create: boolean) {
    return new Promise<IDBDatabase | undefined>((resolve, reject) => {
        const request = indexedDB.open(listDatabase(generation), 1);
        let missing = false;
        request.onupgradeneeded = () => {
            if (create) request.result.createObjectStore(STORE);
            else {
                missing = true;
                request.transaction?.abort();
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () =>
            missing
                ? resolve(undefined)
                : reject(request.error ?? new Error('Stored lists failed.'));
        request.onblocked = () =>
            reject(new Error('Stored lists are open in another window.'));
    });
}

/** Writes the rows into a new list database, one record per transaction while `room` allows. */
export async function writeChunks(
    generation: string,
    pending: PendingRows,
    room: () => Promise<boolean>
) {
    const db = await openList(generation, true);
    if (!db) throw new Error('Stored lists failed.');
    try {
        for (let index = 0; index < pending.chunks; index++) {
            if (!(await room()))
                throw new DOMException(
                    'Too little space for stored lists.',
                    'QuotaExceededError'
                );
            const transaction = db.transaction(STORE, 'readwrite', RELAXED);
            transaction.objectStore(STORE).put(pending.chunk(index), index);
            await settled(transaction);
        }
    } finally {
        db.close();
    }
}

const cancelled = () => new DOMException('The provider closed.', 'AbortError');

/**
 * Reads a list's records, building rows as each arrives. Aborting `signal`
 * stops the read and lets what it read go at once: the abort event, after
 * which the transaction lets its requests go, arrives only in a later task,
 * while the next source may build its lists at once.
 */
export async function readChunks(
    generation: string,
    count: number,
    rows: number,
    signal?: AbortSignal
) {
    if (signal?.aborted) throw cancelled();
    const db = await openList(generation, false);
    if (!db) return undefined;
    try {
        return await new Promise<Row[] | undefined>((resolve, reject) => {
            if (signal?.aborted) {
                reject(cancelled());
                return;
            }
            const transaction = db.transaction(STORE, 'readonly');
            /** Rows built so far; only this holds them until the list is complete. */
            let built: (Row[] | undefined)[] | undefined = new Array(count);
            let result: Row[] | undefined;
            const stop = () => {
                built = undefined;
                result = undefined;
                try {
                    transaction.abort();
                } catch {
                    // The read already finished.
                }
            };
            signal?.addEventListener('abort', stop);
            let pending = count;
            const finish = () => {
                const parts = built;
                built = undefined;
                if (!parts || parts.some((part) => !part)) return;
                const all = ([] as Row[]).concat(...(parts as Row[][]));
                if (all.length === rows) result = all;
            };
            if (!pending) finish();
            // Separate requests let input events run between large records.
            for (let index = 0; index < count; index++) {
                const request = transaction.objectStore(STORE).get(index);
                request.onsuccess = () => {
                    if (!built) return;
                    built[index] = fromColumns(request.result);
                    if (!--pending) finish();
                };
            }
            transaction.oncomplete = () => {
                signal?.removeEventListener('abort', stop);
                resolve(result);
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
    } finally {
        db.close();
    }
}
