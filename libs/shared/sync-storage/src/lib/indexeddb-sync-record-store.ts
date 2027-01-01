const STORE = 'records';

/** What a per-address sync record store needs to know about its records. */
export interface SyncRecordStoreConfig<TAddress, TRecord> {
    /** IndexedDB name prefix; the instance id is appended after a colon. */
    readonly databasePrefix: string;
    /** Leads the error messages, such as `Favorite` or `Activity`. */
    readonly label: string;
    readonly addressKey: (address: TAddress) => string;
    readonly assertRecord: (address: TAddress, record: TRecord) => void;
}

interface SyncAddress {
    readonly instanceId: string;
    readonly sourceId: string;
}

type Visitor<TRecord, T> = (
    current: TRecord | null,
    store: IDBObjectStore,
    key: string
) => T;

/**
 * One IndexedDB database per instance with a `records` store keyed by address,
 * indexed by source and by pending count. Shared by the favorites and activity
 * sync stores; each database is opt-in and never touches the legacy ones.
 */
export class IndexedDbSyncRecordStore<
    TAddress extends SyncAddress,
    TRecord extends { readonly pending: readonly TPending[] },
    TPending,
> {
    private readonly name: string;

    constructor(
        private readonly instanceId: string,
        private readonly config: SyncRecordStoreConfig<TAddress, TRecord>
    ) {
        this.name = `${config.databasePrefix}:${instanceId}`;
    }

    read(address: TAddress): Promise<TRecord | null> {
        return this.visit(address, 'readonly', (current) => current);
    }

    mutate(
        address: TAddress,
        change: (current: TRecord | null) => TRecord
    ): Promise<TRecord> {
        return this.visit(address, 'readwrite', (current, store, key) => {
            const next = change(current);
            this.config.assertRecord(address, next);
            store.put(
                {
                    address,
                    sourceId: address.sourceId,
                    record: next,
                    pendingCount: next.pending.length,
                },
                key
            );
            return next;
        });
    }

    async entries(
        sourceId: string
    ): Promise<{ address: TAddress; record: TRecord }[]> {
        const database = await this.open();
        try {
            return await new Promise((resolve, reject) => {
                const tx = database.transaction(STORE, 'readonly');
                const read = tx
                    .objectStore(STORE)
                    .index('source')
                    .getAll(sourceId);
                tx.oncomplete = () =>
                    resolve(
                        read.result.map((row) => ({
                            address: row.address,
                            record: row.record,
                        }))
                    );
                tx.onabort = tx.onerror = () => reject(tx.error);
            });
        } finally {
            database.close();
        }
    }

    async pending(): Promise<TPending[]> {
        const database = await this.open();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = database.transaction(STORE, 'readonly');
                const read = transaction
                    .objectStore(STORE)
                    .index('pending')
                    .getAll(IDBKeyRange.lowerBound(1));
                transaction.oncomplete = () =>
                    resolve(
                        read.result.reduce<TPending[]>(
                            (all: TPending[], row: { record: TRecord }) =>
                                all.concat(row.record.pending),
                            []
                        )
                    );
                transaction.onabort = transaction.onerror = () =>
                    reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    /** Runs `visit` inside one transaction on the record stored under `key`. */
    protected async transaction<T>(
        key: string,
        mode: IDBTransactionMode,
        visit: Visitor<TRecord, T>
    ): Promise<T> {
        const database = await this.open();
        try {
            return await new Promise<T>((resolve, reject) => {
                const transaction = database.transaction(STORE, mode);
                const store = transaction.objectStore(STORE);
                let result: T;
                let failure: unknown;
                const read = store.get(key);
                read.onsuccess = () => {
                    try {
                        result = visit(read.result?.record ?? null, store, key);
                    } catch (error) {
                        failure = error;
                        transaction.abort();
                    }
                };
                transaction.oncomplete = () => resolve(result);
                transaction.onerror = transaction.onabort = () =>
                    reject(
                        failure ??
                            transaction.error ??
                            new Error(`${this.config.label} storage failed`)
                    );
            });
        } finally {
            database.close();
        }
    }

    private visit<T>(
        address: TAddress,
        mode: IDBTransactionMode,
        visit: Visitor<TRecord, T>
    ): Promise<T> {
        if (address.instanceId !== this.instanceId) {
            throw new Error(`${this.config.label} profile mismatch`);
        }
        return this.transaction(this.config.addressKey(address), mode, visit);
    }

    private open(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.name, 1);
            request.onupgradeneeded = () => {
                const store = request.result.createObjectStore(STORE);
                store.createIndex('pending', 'pendingCount');
                store.createIndex('source', 'sourceId');
            };
            request.onerror = () => reject(request.error);
            let blocked = false;
            request.onblocked = () => {
                blocked = true;
                reject(
                    new Error(`${this.config.label} storage upgrade blocked`)
                );
            };
            request.onsuccess = () => {
                if (blocked) return request.result.close();
                request.result.onversionchange = () => request.result.close();
                resolve(request.result);
            };
        });
    }
}
