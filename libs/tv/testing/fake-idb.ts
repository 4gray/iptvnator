import type { TestContext } from 'node:test';

/**
 * The parts of IndexedDB the TV uses, kept in memory: named databases, each
 * reached through connections of its own. A test can hold transactions,
 * requests and deletions open to stand for a slow TV disk.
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
    /** Requests the test holds; the transaction keeps them, as browsers do. */
    private waiting: (() => void)[] = [];
    /** Undoes the transaction's changes when it fails or aborts. */
    private undo: (() => void)[] = [];
    constructor(
        private db: FakeDatabase,
        readonly mode: string
    ) {
        this.settle();
    }
    /** The name of the database the transaction belongs to. */
    get database() {
        return this.db.name;
    }
    objectStore(name: string) {
        const env = this.db.env;
        const records = this.db.records(name);
        const restore = (recordId: string) => {
            const before = records.get(recordId);
            this.undo.push(() =>
                before
                    ? records.set(recordId, before)
                    : records.delete(recordId)
            );
        };
        const request = (operation: string, run: () => unknown, key?: Key) => {
            this.operations.push(operation);
            const request: FakeRequest = { error: null, result: run() };
            this.pending++;
            const deliver = () => {
                if (this.aborted) return;
                if (operation === 'get') env.noteRead(request.result);
                request.onsuccess?.();
                if (!--this.pending) this.settle();
            };
            if (
                key !== undefined &&
                env.holdRequest?.(operation, key, this.database)
            )
                this.waiting.push(deliver);
            else setTimeout(deliver, 0);
            return request;
        };
        const id = (key: Key) => JSON.stringify(key);
        return {
            put: (value: unknown, key: Key) => {
                const thrown = env.throwOnPut;
                env.throwOnPut = undefined;
                if (thrown) throw thrown;
                return request('put', () => {
                    restore(id(key));
                    records.set(id(key), {
                        key,
                        value: structuredClone(value),
                    });
                    return key;
                });
            },
            // Each read is a new copy, as in browsers.
            get: (key: Key) =>
                request(
                    'get',
                    () => structuredClone(records.get(id(key))?.value),
                    key
                ),
            getAll: () =>
                request('getAll', () =>
                    [...records.values()].map((r) => structuredClone(r.value))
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
                        ) {
                            restore(name);
                            records.delete(name);
                        }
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
        this.rollBack();
        // As in browsers, the transaction lets its requests go and fires its
        // abort event only in a later task.
        setTimeout(() => {
            this.waiting.splice(0);
            this.onabort?.();
        }, 0);
    }
    fail(error: DOMException, fromRequest = false) {
        if (this.finished) return;
        this.finished = true;
        // A failed request's error event comes first, before the reason is set;
        // a failed commit only aborts.
        if (fromRequest) this.onerror?.();
        this.error = error;
        this.rollBack();
        this.onabort?.();
    }
    private rollBack() {
        this.undo
            .splice(0)
            .reverse()
            .forEach((undo) => undo());
    }
    /** Completes once its requests are done, unless the test holds it. */
    private settle() {
        setTimeout(() => {
            if (this.pending || this.finished) return;
            if (this.db.env.hold?.(this)) this.db.env.held.push(this);
            else this.complete();
        }, 0);
    }
}

/** What one named database stores. */
export class FakeDatabase {
    readonly stores = new Map<string, Records>();
    readonly connections = new Set<FakeConnection>();
    constructor(
        readonly name: string,
        readonly env: FakeIndexedDb
    ) {}
    records(name: string): Records {
        const records = this.stores.get(name);
        if (!records) throw new Error(`No object store ${name}`);
        return records;
    }
    /** Roughly the space the browser would report the database to use. */
    size() {
        let bytes = 0;
        this.stores.forEach((records) =>
            records.forEach(
                ({ key, value }) =>
                    (bytes +=
                        JSON.stringify(key).length +
                        (JSON.stringify(value)?.length ?? 0))
            )
        );
        return bytes;
    }
}

/** What `indexedDB.open()` answers: one connection to a database. */
export class FakeConnection {
    onversionchange?: () => void;
    onclose?: () => void;
    closed = false;
    readonly objectStoreNames = {
        contains: (name: string) => this.db.stores.has(name),
    };
    constructor(private db: FakeDatabase) {
        db.connections.add(this);
    }
    get name() {
        return this.db.name;
    }
    createObjectStore(name: string) {
        this.db.stores.set(name, new Map());
    }
    transaction(_stores: string | string[], mode = 'readonly') {
        if (this.closed)
            throw new DOMException(
                'The database connection is closing.',
                'InvalidStateError'
            );
        const transaction = new FakeTransaction(this.db, mode);
        this.db.env.transactions.push(transaction);
        return transaction;
    }
    close() {
        this.closed = true;
        this.db.connections.delete(this);
    }
}

/** Every database of one test, and what the test holds open. */
export class FakeIndexedDb {
    /** Decides which finished transactions stay open until {@link release}. */
    hold?: (transaction: FakeTransaction) => boolean;
    /** Decides which requests never answer; their transaction keeps them. */
    holdRequest?: (
        operation: string,
        key: unknown,
        database: string
    ) => boolean;
    /** The next put() throws this at once, as the e2e save failures do. */
    throwOnPut?: DOMException;
    /** Existing databases whose deletion is asked for now wait for this, as one waiting for transactions does. */
    deleting?: Promise<void>;
    readonly held: FakeTransaction[] = [];
    readonly transactions: FakeTransaction[] = [];
    /** The first object in the first row of every list record read, weakly: what reads still hold. */
    readonly readRows: WeakRef<object>[] = [];
    readonly databases = new Map<string, FakeDatabase>();
    /** Every database deletion asked for, by name, in order. */
    readonly deletions: string[] = [];
    names() {
        return [...this.databases.keys()].sort();
    }
    /** Every key of a store, across the databases that have one. */
    keys(store: string) {
        return [...this.databases.values()]
            .filter((db) => db.stores.has(store))
            .flatMap((db) =>
                [...db.records(store).values()].map((record) => record.key)
            );
    }
    /** The records of the first database with that store. */
    records(store: string): Records {
        const db = [...this.databases.values()].find((candidate) =>
            candidate.stores.has(store)
        );
        if (!db) throw new Error(`No object store ${store}`);
        return db.records(store);
    }
    usage() {
        let bytes = 0;
        this.databases.forEach((db) => (bytes += db.size()));
        return bytes;
    }
    noteRead(result: unknown) {
        const values = (result as { values?: unknown } | undefined)?.values;
        const row = Array.isArray(values) ? values[0] : undefined;
        const inner: unknown = Array.isArray(row)
            ? row.find((value) => !!value && typeof value === 'object')
            : undefined;
        if (inner) this.readRows.push(new WeakRef(inner as object));
    }
    /** Lets the held transactions complete, or fail with `error`. */
    release(error?: DOMException, fromRequest = false) {
        this.held
            .splice(0)
            .forEach((transaction) =>
                error
                    ? transaction.fail(error, fromRequest)
                    : transaction.complete()
            );
    }
}

type Handlers = Record<string, unknown>;
const call = (request: Handlers, handler: string) =>
    (request[handler] as (() => void) | undefined)?.();
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Replaces IndexedDB for one test with an empty in-memory one. As in
 * browsers, opening a database waits for its deletion. `databases()`, which
 * Chromium 68 lacks, is offered only when asked for.
 */
export function fakeIndexedDb(t: TestContext, { listsDatabases = false } = {}) {
    const env = new FakeIndexedDb();
    const deleting = new Map<string, Promise<void>>();
    const scope = globalThis as Record<string, unknown>;
    const previous = {
        indexedDB: scope.indexedDB,
        IDBKeyRange: scope.IDBKeyRange,
    };
    function open(name: string, request: Handlers) {
        let db = env.databases.get(name);
        const created = !db;
        if (!db) {
            db = new FakeDatabase(name, env);
            env.databases.set(name, db);
        }
        const connection = new FakeConnection(db);
        request.result = connection;
        if (created) {
            let aborted = false;
            request.transaction = { abort: () => (aborted = true) };
            call(request, 'onupgradeneeded');
            request.transaction = null;
            if (aborted) {
                // A database whose creation was undone does not exist.
                connection.close();
                env.databases.delete(name);
                request.error = new DOMException('Aborted.', 'AbortError');
                call(request, 'onerror');
                return;
            }
        }
        call(request, 'onsuccess');
    }
    /** Closes the database's connections, as their version change does, then deletes it. */
    async function remove(
        name: string,
        request: Handlers,
        held: Promise<void> | undefined
    ) {
        await nextTask();
        const db = env.databases.get(name);
        if (db) {
            db.connections.forEach((connection) =>
                connection.onversionchange?.()
            );
            if (db.connections.size) call(request, 'onblocked');
            await held;
            db.connections.forEach((connection) => connection.close());
            if (env.databases.get(name) === db) env.databases.delete(name);
        }
        call(request, 'onsuccess');
    }
    const factory: Handlers = {
        open(name: string) {
            const request: Handlers = {};
            void (deleting.get(name) ?? Promise.resolve())
                .then(nextTask)
                .then(() => open(name, request));
            return request;
        },
        deleteDatabase(name: string) {
            env.deletions.push(name);
            const request: Handlers = {};
            // A deletion asked for while the test holds deletions waits for it.
            const held = env.deleting;
            const running = (deleting.get(name) ?? Promise.resolve()).then(() =>
                remove(name, request, held)
            );
            deleting.set(name, running);
            void running.then(() => {
                if (deleting.get(name) === running) deleting.delete(name);
            });
            return request;
        },
    };
    if (listsDatabases)
        factory.databases = async () =>
            env.names().map((name) => ({ name, version: 1 }));
    Object.assign(scope, { indexedDB: factory, IDBKeyRange: FakeKeyRange });
    t.after(() => Object.assign(scope, previous));
    return env;
}
