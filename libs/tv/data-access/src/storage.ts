import {
    initialData,
    hydrateUserData,
    type UserData,
    type ProfilePersonalState,
} from '@iptvnator/tv/util';
import type { ServerProfile } from '@iptvnator/shared/interfaces/profiles';
import {
    decodeProfileState,
    encodeProfileState,
    profileStateBinding,
    ProfileStateError,
    type ProfileLibrary,
    type ProfileStateBinding,
} from './profile-personal-state';
import { freeStoredCatalogs } from './catalog-store';
const DATABASE = 'iptvnator-tv-user-data';
const VERSION = 1;
const saveFailed = () =>
    new Error(
        'Local save failed. Free TV storage and retry; this change was not saved.'
    );
export class UserDataStorage {
    private db?: IDBDatabase;
    /**
     * `makeRoom` frees space that can be filled again, the stored lists, when a
     * save finds the TV full; it answers whether it freed any.
     */
    constructor(
        private makeRoom: () => Promise<boolean> = freeStoredCatalogs
    ) {}
    async open(): Promise<void> {
        this.db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(DATABASE, VERSION);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('state');
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () =>
                reject(new Error('Local TV storage could not be opened.'));
            request.onblocked = () =>
                reject(
                    new Error(
                        'Close other IPTVnator TV windows to upgrade local storage.'
                    )
                );
        });
        this.db.onversionchange = () => {
            this.db?.close();
            this.db = undefined;
        };
    }
    async read(): Promise<UserData> {
        if (!this.db) await this.open();
        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction('state', 'readonly');
            const request = transaction.objectStore('state').get('user');
            transaction.oncomplete = () => {
                const saved = request.result as
                    { version: number; data: UserData } | undefined;
                if (saved && saved.version !== VERSION) {
                    reject(new Error('Unsupported TV data version.'));
                    return;
                }
                resolve(saved ? hydrateUserData(saved.data) : initialData());
            };
            transaction.onerror = transaction.onabort = () =>
                reject(new Error('Local TV data could not be read.'));
        });
    }
    /**
     * Read only the named adult profile's partition. Never copy the Default
     * snapshot, and never persist a selection. The caller owns selection/lock
     * verification; this storage is not an independent authentication boundary.
     */
    async readProfileState(
        library: ProfileLibrary,
        profile: ServerProfile
    ): Promise<ProfilePersonalState> {
        const binding = profileStateBinding(library, profile);
        if (!this.db) await this.open();
        const db = this.db;
        if (!db) throw new Error('Local TV storage is unavailable.');
        return new Promise((resolve, reject) => {
            const transaction = db.transaction('state', 'readonly');
            const request = transaction.objectStore('state').get(binding.key);
            transaction.oncomplete = () => {
                try {
                    resolve(decodeProfileState(request.result, binding));
                } catch (error) {
                    reject(error);
                }
            };
            transaction.onerror = transaction.onabort = () =>
                reject(
                    new ProfileStateError(
                        'Saved profile data could not be read.'
                    )
                );
        });
    }

    /**
     * One read/write transaction serializes read-modify-write in IndexedDB,
     * commits membership and outbox/consent together and returns only committed
     * state. The change is pure: it may run again after catalog eviction.
     */
    async updateProfileState(
        library: ProfileLibrary,
        profile: ServerProfile,
        change: (state: ProfilePersonalState) => ProfilePersonalState
    ): Promise<ProfilePersonalState> {
        const binding = profileStateBinding(library, profile);
        return this.saveWithRoom(() => this.mutateProfile(binding, change));
    }

    private async mutateProfile(
        binding: ProfileStateBinding,
        change: (state: ProfilePersonalState) => ProfilePersonalState
    ): Promise<ProfilePersonalState> {
        if (!this.db) await this.open();
        const db = this.db;
        if (!db) throw new Error('Local TV storage is unavailable.');
        return new Promise((resolve, reject) => {
            const transaction = db.transaction('state', 'readwrite');
            const store = transaction.objectStore('state');
            const request = store.get(binding.key);
            let next: ProfilePersonalState;
            let refusal: unknown;
            request.onsuccess = () => {
                try {
                    next = change(decodeProfileState(request.result, binding));
                    const record = encodeProfileState(next, binding);
                    // Synchronous put refusal is not a storage-quota commit failure.
                    try {
                        store.put(record, binding.key);
                    } catch {
                        throw new Error('The save was refused.');
                    }
                } catch (error) {
                    refusal = error;
                    transaction.abort();
                }
            };
            transaction.oncomplete = () => resolve(next);
            transaction.onabort = () =>
                reject(
                    refusal ??
                        transaction.error ??
                        new Error('The save was aborted.')
                );
        });
    }

    async write(data: UserData): Promise<void> {
        await this.saveWithRoom(() => this.put(data));
    }

    private async saveWithRoom<T>(save: () => Promise<T>): Promise<T> {
        try {
            return await save();
        } catch (error) {
            if (error instanceof ProfileStateError) throw error;
            // Sources, settings and progress come before lists, which the
            // TV can download again. Browsers report a full TV only when the
            // save aborts, never as an exception of put().
            if (
                (error as Error | null)?.name !== 'QuotaExceededError' ||
                !(await this.makeRoom().catch(() => false))
            )
                throw saveFailed();
            return save().catch((failure) => {
                if (failure instanceof ProfileStateError) throw failure;
                throw saveFailed();
            });
        }
    }
    private async put(data: UserData) {
        if (!this.db) await this.open();
        return new Promise<void>((resolve, reject) => {
            let transaction: IDBTransaction;
            try {
                transaction = this.db!.transaction('state', 'readwrite');
                transaction
                    .objectStore('state')
                    .put({ version: VERSION, data }, 'user');
            } catch {
                reject(new Error('The save was refused.'));
                return;
            }
            transaction.oncomplete = () => resolve();
            // A failed request aborts the save too, and only the abort names
            // why: during the request's error event the reason is not set yet.
            transaction.onabort = () =>
                reject(transaction.error ?? new Error('The save was aborted.'));
        });
    }
    close() {
        this.db?.close();
        this.db = undefined;
    }
}
/** Serializes edits so simultaneous progress/favorite/source writes cannot clobber each other. */
export class UserDataRepository {
    data = initialData();
    private loaded = false;
    private pending = Promise.resolve();
    constructor(
        private storage: Pick<UserDataStorage, 'read' | 'write'>,
        private changed: (data: UserData) => void
    ) {}
    async load() {
        this.data = await this.storage.read();
        this.loaded = true;
        this.changed(this.data);
    }
    update(change: (data: UserData) => UserData) {
        if (!this.loaded)
            return Promise.reject(
                new Error('Load saved TV data before making changes.')
            );
        const operation = this.pending.then(async () => {
            const next = change(this.data);
            await this.storage.write(next);
            this.data = next;
            this.changed(next);
        });
        this.pending = operation.catch(() => undefined);
        return operation;
    }
}
