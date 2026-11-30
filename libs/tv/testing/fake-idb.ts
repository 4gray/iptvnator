import type { TestContext } from 'node:test';

/**
 * The parts of IndexedDB the TV's list store uses, kept in memory. A test can
 * hold transactions open to stand for a slow TV disk.
 */
type Key = string | number | Key[];
type Records = Map<string, { key: Key; value: unknown }>;

const rank = (key: Key) =>
    Array.isArray(key) ? 3 : typeof key === 'string' ? 2 : 1;
function compare(a: Key, b: Key): number {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (Array.isArray(a) && Array.isArray(b)) {
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
            const order = compare(a[i], b[i]);
            if (order) return order;
        }
        return a.length - b.length;
    }
    return a < b ? -1 : a > b ? 1 : 0;
}

class FakeKeyRange {
    constructor(
        private lower: Key,
        private upper: Key,
        private lowerOpen = false,
        private upperOpen = false
    ) {}
    static bound(lower: Key, upper: Key, lowerOpen = false, upperOpen = false) {
        return new FakeKeyRange(lower, upper, lowerOpen, upperOpen);
    }
    includes(key: Key) {
        const low = compare(key, this.lower);
        const high = compare(key, this.upper);
        return (
            (this.lowerOpen ? low > 0 : low >= 0) &&
            (this.upperOpen ? high < 0 : high <= 0)
        );
    }
}

interface FakeRequest {
    result?: unknown;
    error: null;
    onsuccess?: () => void;
    onerror?: () => void;
}

export class FakeTransaction {
    oncomplete?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    error: DOMException | null = null;
    /** What the transaction did, such as `put` or `delete`, in order. */
    readonly operations: string[] = [];
    finished = false;
    aborted = false;
    private pending = 0;
    constructor(
        private db: FakeDatabase,
        readonly mode: string
    ) {
        this.settle();
    }
    objectStore(name: string) {
        const records = this.db.records(name);
        const request = (operation: string, run: () => unknown) => {
            this.operations.push(operation);
            const request: FakeRequest = { error: null, result: run() };
            this.pending++;
            setTimeout(() => {
                if (this.aborted) return;
                request.onsuccess?.();
                if (!--this.pending) this.settle();
            }, 0);
            return request;
        };
        const id = (key: Key) => JSON.stringify(key);
        return {
            put: (value: unknown, key: Key) =>
                request('put', () => {
                    records.set(id(key), {
                        key,
                        value: structuredClone(value),
                    });
                    return key;
                }),
            get: (key: Key) =>
                request('get', () => records.get(id(key))?.value),
            getAll: () =>
                request('getAll', () =>
                    [...records.values()].map((r) => r.value)
                ),
            getAllKeys: () =>
                request('getAllKeys', () =>
                    [...records.values()].map((r) => r.key)
                ),
            delete: (key: Key | FakeKeyRange) =>
                request('delete', () => {
                    for (const [name, record] of records)
                        if (
                            key instanceof FakeKeyRange
                                ? key.includes(record.key)
                                : id(key) === name
                        )
                            records.delete(name);
                }),
        };
    }
    complete() {
        if (this.finished) return;
        this.finished = true;
        this.oncomplete?.();
    }
    abort() {
        if (this.finished)
            throw new DOMException('It finished.', 'InvalidStateError');
        this.finished = true;
        this.aborted = true;
        this.onabort?.();
    }
    fail(error: DOMException) {
        if (this.finished) return;
        this.finished = true;
        this.error = error;
        this.onerror?.();
    }
    /** Completes once its requests are done, unless the test holds it. */
    private settle() {
        setTimeout(() => {
            if (this.pending || this.finished) return;
            if (this.db.hold?.(this)) this.db.held.push(this);
            else this.complete();
        }, 0);
    }
}

export class FakeDatabase {
    /** Decides which finished transactions stay open until {@link release}. */
    hold?: (transaction: FakeTransaction) => boolean;
    readonly held: FakeTransaction[] = [];
    readonly transactions: FakeTransaction[] = [];
    onversionchange?: () => void;
    onclose?: () => void;
    readonly objectStoreNames = {
        contains: (name: string) => this.stores.has(name),
    };
    private stores = new Map<string, Records>();
    createObjectStore(name: string) {
        this.stores.set(name, new Map());
    }
    transaction(_stores: string | string[], mode = 'readonly') {
        const transaction = new FakeTransaction(this, mode);
        this.transactions.push(transaction);
        return transaction;
    }
    close() {
        return undefined;
    }
    records(name: string): Records {
        const records = this.stores.get(name);
        if (!records) throw new Error(`No object store ${name}`);
        return records;
    }
    keys(name: string) {
        return [...this.records(name).values()].map((record) => record.key);
    }
    /** Lets the held transactions complete, or fail with `error`. */
    release(error?: DOMException) {
        this.held
            .splice(0)
            .forEach((transaction) =>
                error ? transaction.fail(error) : transaction.complete()
            );
    }
}

/** Replaces IndexedDB for one test with an empty in-memory database. */
export function fakeIndexedDb(t: TestContext) {
    const db = new FakeDatabase();
    const scope = globalThis as Record<string, unknown>;
    const previous = {
        indexedDB: scope.indexedDB,
        IDBKeyRange: scope.IDBKeyRange,
    };
    const factory = {
        open() {
            const request: Record<string, unknown> = {};
            setTimeout(() => {
                request.result = db;
                (request.onupgradeneeded as (() => void) | undefined)?.();
                (request.onsuccess as () => void)();
            }, 0);
            return request;
        },
    };
    Object.assign(scope, { indexedDB: factory, IDBKeyRange: FakeKeyRange });
    t.after(() => Object.assign(scope, previous));
    return db;
}
