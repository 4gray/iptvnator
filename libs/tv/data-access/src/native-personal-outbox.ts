import type { ServerStateStore } from './db8-server-state-store';
import {
    nativePersonalOutboxStore,
    PERSONAL_OUTBOX_KEY,
    PERSONAL_OUTBOX_LIMIT,
} from './db8-personal-outbox-store';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;
type Records = Record<string, unknown>;
type Envelope = { version: 1; owner: string; records: Records };
const invalid = () => new Error('Private TV outbox could not be verified.');
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const empty = (): Records => Object.create(null);

/** One owner-wide serialized read/compare/commit queue over a separate bounded DB8 slot.
 * Native server mirrors never enter this envelope. A write is successful only after
 * the DB8 adapter has verified its CAS and read-back. */
export class NativePersonalOutbox {
    private queue = Promise.resolve();
    private cached?: Records;
    constructor(
        private owner: string,
        private store: ServerStateStore
    ) {}
    private async load(): Promise<Records> {
        const raw = await this.store.getItem(PERSONAL_OUTBOX_KEY);
        if (raw === null) return empty();
        if (new Blob([raw]).size > PERSONAL_OUTBOX_LIMIT) throw invalid();
        const row = JSON.parse(raw) as Envelope;
        if (
            !row ||
            row.version !== 1 ||
            row.owner !== this.owner ||
            Object.keys(row).length !== 3 ||
            !row.records ||
            typeof row.records !== 'object' ||
            Array.isArray(row.records)
        )
            throw invalid();
        for (const key of Object.keys(row.records)) {
            const parts: unknown = JSON.parse(key);
            if (
                !Array.isArray(parts) ||
                parts.length !== 3 ||
                parts.some(
                    (p) => typeof p !== 'string' || !p || p.length > 8192
                ) ||
                !['activity', 'history', 'favorite', 'migration'].includes(
                    parts[0]
                )
            )
                throw invalid();
        }
        return Object.assign(empty(), row.records);
    }
    private serialize(records: Records) {
        const raw = JSON.stringify({ version: 1, owner: this.owner, records });
        if (new Blob([raw]).size > PERSONAL_OUTBOX_LIMIT)
            throw new DOMException(
                'Private TV sync outbox is full; changes were not queued.',
                'QuotaExceededError'
            );
        return raw;
    }
    private serial<T>(task: () => Promise<T>): Promise<T> {
        const next = this.queue.then(task);
        this.queue = next.then(
            () => undefined,
            () => undefined
        );
        return next;
    }
    read<T>(visit: (records: Readonly<Records>) => T): Promise<T> {
        return this.serial(async () =>
            visit((this.cached ??= await this.load()))
        );
    }
    /** A failed quota or CAS never changes the cache or claims a local commit. */
    mutate<T>(visit: (records: Records) => T): Promise<T> {
        return this.serial(async () => {
            const current = await this.load();
            const records = Object.assign(empty(), copy(current));
            const result = visit(records);
            const raw = this.serialize(records);
            if (raw !== this.serialize(current))
                await this.store.setItem(PERSONAL_OUTBOX_KEY, raw);
            this.cached = records;
            return result;
        });
    }
}

const runtimes = new Map<string, NativePersonalOutbox>();
/** Only the separately packaged, owner-verified native server client selects this path. */
export function nativeOutbox(): NativePersonalOutbox | undefined {
    if (
        typeof __TV_SERVER_CLIENT_ENABLED__ === 'undefined' ||
        !__TV_SERVER_CLIENT_ENABLED__ ||
        typeof window === 'undefined'
    )
        return undefined;
    const runtime = window as unknown as {
        webOSSystem?: { identifier?: string };
        PalmSystem?: { identifier?: string };
    };
    const owner = (
        runtime.webOSSystem?.identifier ||
        runtime.PalmSystem?.identifier ||
        ''
    ).split(' ')[0];
    if (
        ![
            'com.iptvnator.tv.serverclient',
            'com.iptvnator.tv.nightly.serverclient',
        ].includes(owner)
    )
        return undefined;
    let outbox = runtimes.get(owner);
    if (!outbox) {
        const store = nativePersonalOutboxStore(owner);
        if (!store) throw invalid();
        outbox = new NativePersonalOutbox(owner, store);
        runtimes.set(owner, outbox);
    }
    return outbox;
}
export const outboxKey = (
    kind: 'activity' | 'history' | 'favorite' | 'migration',
    namespace: string,
    key: string
) => JSON.stringify([kind, namespace, key]);
export const outboxClone = copy;

/** Do not create a legacy IDB on a new native profile, or delete/change an old one.
 * Only existing version-one records are read. Abort a would-be first upgrade. */
export function readLegacyOutbox<T>(
    name: string,
    select: (key: IDBValidKey, value: unknown) => T | undefined
): Promise<T[]> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        let absent = false;
        let blocked = false;
        request.onupgradeneeded = (event) => {
            if (event.oldVersion === 0) {
                absent = true;
                request.transaction?.abort();
            }
        };
        request.onblocked = () => {
            blocked = true;
            reject(invalid());
        };
        request.onerror = () =>
            absent ? resolve([]) : reject(request.error ?? invalid());
        request.onsuccess = () => {
            const db = request.result;
            if (blocked || absent) {
                db.close();
                return;
            }
            const rows: T[] = [];
            try {
                const transaction = db.transaction('records', 'readonly');
                const cursor = transaction.objectStore('records').openCursor();
                let failure: unknown;
                cursor.onsuccess = () => {
                    try {
                        const current = cursor.result;
                        if (!current) return;
                        const value = select(current.key, current.value);
                        if (value !== undefined) rows.push(value);
                        current.continue();
                    } catch (error) {
                        failure = error;
                        transaction.abort();
                    }
                };
                transaction.oncomplete = () => {
                    db.close();
                    resolve(rows);
                };
                transaction.onabort = transaction.onerror = () => {
                    db.close();
                    reject(failure ?? transaction.error ?? invalid());
                };
            } catch (error) {
                db.close();
                reject(error);
            }
        };
    });
}
