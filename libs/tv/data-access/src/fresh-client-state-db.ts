import {
    FRESH_STATE_KEY,
    FRESH_STATE_LIMIT,
    nativeFreshStateStore,
    isServerClientOwner,
    type ServerStateStore,
    type ServerClientOwner,
} from './db8-server-state-store';

const defaultOwner = 'com.iptvnator.tv.serverclient';
const invalid = () =>
    new Error('Private beta TV storage could not be verified.');
type State = Record<string, unknown>;
type Envelope = { version: 1; owner: ServerClientOwner; state: State };
type Request = {
    result?: unknown;
    onsuccess?: () => void;
    onerror?: () => void;
};
type Work = { request: Request; run: (state: State) => unknown };

function validKey(key: string, journal = true): boolean {
    if (key === 'user') return true;
    if (typeof key !== 'string' || key.length > 4096) return false;
    try {
        const value = JSON.parse(key);
        if (!Array.isArray(value)) return false;
        if (value.length === 2 && value[0] === 'playback-checkpoints')
            return journal && validKey(value[1], false);
        return (
            value.length === 4 &&
            value[0] === 'profile-personal-state' &&
            value.slice(1).every((item) => typeof item === 'string' && !!item)
        );
    } catch {
        return false;
    }
}
function clone<T>(value: T): T {
    return value === undefined ? value : JSON.parse(JSON.stringify(value));
}
function deserialize(raw: string | null, owner: ServerClientOwner): State {
    if (raw === null) return Object.create(null);
    if (new Blob([raw]).size > FRESH_STATE_LIMIT) throw invalid();
    const row = JSON.parse(raw) as Envelope;
    if (
        !row ||
        row.version !== 1 ||
        row.owner !== owner ||
        !row.state ||
        typeof row.state !== 'object' ||
        Array.isArray(row.state) ||
        Object.keys(row).length !== 3 ||
        !Object.keys(row.state).every(validKeySafe)
    )
        throw invalid();
    return Object.assign(Object.create(null), row.state);
}
function validKeySafe(key: string) {
    return validKey(key);
}
function serialize(state: State, owner: ServerClientOwner) {
    const value = JSON.stringify({
        version: 1,
        owner,
        state,
    } satisfies Envelope);
    if (new Blob([value]).size > FRESH_STATE_LIMIT)
        throw new DOMException(
            'Private TV state budget exceeded.',
            'QuotaExceededError'
        );
    return value;
}

/** Narrow state-store adapter, not a general IndexedDB implementation. The TV
 * repository uses get/put/delete on one store. Each transaction reads the
 * exact verified DB8 row, stages JSON copies, and completes only after a
 * revision-fenced durable write/readback. Never opens another app's IDB. */
class StateTransaction {
    oncomplete?: () => void;
    onabort?: () => void;
    onerror?: () => void;
    error?: unknown;
    private operations: Work[] = [];
    private aborted = false;
    private finished = false;
    private changed = false;
    constructor(private writable: boolean) {}
    objectStore(name: string) {
        if (name !== 'state') throw invalid();
        return {
            get: (key: string) =>
                this.enqueue(key, (state) => clone(state[key])),
            put: (value: unknown, key: string) => {
                this.requireWrite();
                const copy = clone(value);
                if (!validKey(key) || !copy || typeof copy !== 'object')
                    throw invalid();
                // Snapshots are objects; only the playback journal is an array.
                const journal =
                    key !== 'user' &&
                    JSON.parse(key)[0] === 'playback-checkpoints';
                if (Array.isArray(copy) !== journal) throw invalid();
                return this.enqueue(key, (state) => {
                    this.changed = true;
                    state[key] = copy;
                    return key;
                });
            },
            delete: (key: string) => {
                this.requireWrite();
                return this.enqueue(key, (state) => {
                    if (key in state) this.changed = true;
                    delete state[key];
                });
            },
        };
    }
    private requireWrite() {
        if (!this.writable)
            throw new DOMException('Read-only transaction.', 'ReadOnlyError');
    }
    private enqueue(key: string, run: Work['run']): Request {
        if (this.finished || this.aborted || !validKey(key)) throw invalid();
        const request: Request = {};
        this.operations.push({ request, run });
        return request;
    }
    abort() {
        if (this.finished) throw invalid();
        this.aborted = true;
    }
    async run(store: ServerStateStore, owner: ServerClientOwner) {
        try {
            const state = deserialize(
                await store.getItem(FRESH_STATE_KEY),
                owner
            );
            // onSuccess handlers may append operations, exactly as IDB's synchronous request callbacks.
            for (let i = 0; i < this.operations.length && !this.aborted; i++) {
                const { request, run } = this.operations[i];
                request.result = run(state);
                request.onsuccess?.();
            }
            if (this.aborted) throw this.error ?? invalid();
            if (this.changed)
                await store.setItem(FRESH_STATE_KEY, serialize(state, owner));
        } catch (error) {
            this.error = error;
            this.finished = true;
            this.onabort?.();
            return;
        }
        this.finished = true;
        this.oncomplete?.();
    }
}

/** Caller supplies the owning DB8 store, whose compare-and-swap and readback
 * are independently verified. A closed connection rejects new transactions. */
export async function createFreshStateDatabase(
    store: ServerStateStore,
    owner: ServerClientOwner = defaultOwner
) {
    deserialize(await store.getItem(FRESH_STATE_KEY), owner);
    let queue = Promise.resolve();
    let closed = false;
    const db = {
        onversionchange: undefined,
        close() {
            closed = true;
        },
        transaction(name: string, mode: IDBTransactionMode = 'readonly') {
            if (
                closed ||
                name !== 'state' ||
                (mode !== 'readonly' && mode !== 'readwrite')
            )
                throw invalid();
            const transaction = new StateTransaction(mode === 'readwrite');
            queue = queue
                .then(() => transaction.run(store, owner))
                .catch(() => undefined);
            return transaction;
        },
    };
    // All uses in UserDataStorage are limited to the three typed state operations above.
    return db as unknown as IDBDatabase;
}

export function freshClientStateDatabase(
    expectedOwner: string
): Promise<IDBDatabase> {
    const store = nativeFreshStateStore(expectedOwner);
    if (!store || !isServerClientOwner(expectedOwner))
        return Promise.reject(invalid());
    return createFreshStateDatabase(store, expectedOwner);
}
