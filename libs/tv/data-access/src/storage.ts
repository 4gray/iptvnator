import {
    tvStorageKey,
    initialData,
    hydrateUserData,
    type UserData,
    type LibrarySettings,
    type ProfilePersonalState,
    type Progress,
} from '@iptvnator/tv/util';
import type {
    ServerProfile,
    ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import {
    decodeProfileState,
    encodeProfileState,
    profileStateBinding,
    ProfileStateError,
    type ProfileLibrary,
    type ProfileStateBinding,
} from './profile-personal-state';
import { readResumePrefetchEligibility } from './resume-prefetch-eligibility';
import { validResumePrefetchGrant } from './resume-prefetch-grant';
import { freeStoredCatalogs } from './catalog-store';
import {
    afterReads,
    appendJournal,
    applyCheckpoint,
    checkpointFingerprint,
    foldJournal,
    journalKey,
} from './playback-journal';
const DATABASE = tvStorageKey('iptvnator-tv-user-data');
const VERSION = 1;
type Checkpoint = { progress: Progress; fingerprint: string };
class SaveError extends Error {
    constructor(readonly quota: boolean) {
        super(
            'Local save failed. Free TV storage and retry; this change was not saved.'
        );
    }
}
const saveFailed = (error?: unknown) =>
    new SaveError((error as Error | undefined)?.name === 'QuotaExceededError');
export class UserDataStorage {
    private db?: IDBDatabase;
    private checkpointRetry = new Map<string, number>();
    /**
     * `makeRoom` frees space that can be filled again, the stored lists, when a
     * save finds the TV full; it answers whether it freed any.
     */
    constructor(
        private makeRoom: () => Promise<boolean> = freeStoredCatalogs,
        private openState?: () => Promise<IDBDatabase>
    ) {}
    async open(): Promise<void> {
        this.db = this.openState
            ? await this.openState()
            : await new Promise<IDBDatabase>((resolve, reject) => {
                  const request = indexedDB.open(DATABASE, VERSION);
                  request.onupgradeneeded = () => {
                      request.result.createObjectStore('state');
                  };
                  request.onsuccess = () => resolve(request.result);
                  request.onerror = () =>
                      reject(
                          new Error('Local TV storage could not be opened.')
                      );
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
            const store = transaction.objectStore('state');
            const request = store.get('user');
            const journal = store.get(journalKey('user'));
            transaction.oncomplete = () => {
                const saved = request.result as
                    { version: number; data: UserData } | undefined;
                if (saved && saved.version !== VERSION) {
                    reject(new Error('Unsupported TV data version.'));
                    return;
                }
                try {
                    const data = saved
                        ? hydrateUserData(saved.data)
                        : initialData();
                    if (
                        journal.result !== undefined &&
                        !this.checkpointRetry.has('user')
                    )
                        this.checkpointRetry.set('user', Date.now() + 120_000);
                    resolve(foldJournal(data, journal.result, data.sources));
                } catch (error) {
                    reject(error);
                }
            };
            transaction.onerror = transaction.onabort = () =>
                reject(new Error('Local TV data could not be read.'));
        });
    }
    async readResumePrefetchEligibility(
        library: LibrarySettings,
        freshlyAuthenticatedList: ServerProfileList,
        signal: AbortSignal,
        isCurrent: () => boolean
    ) {
        if (
            signal.aborted ||
            !isCurrent() ||
            !validResumePrefetchGrant(library)
        )
            return [];
        if (!this.db) await this.open();
        if (!this.db || signal.aborted || !isCurrent()) return [];
        return readResumePrefetchEligibility(
            this.db,
            library,
            freshlyAuthenticatedList,
            signal,
            isCurrent
        );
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
            const store = transaction.objectStore('state');
            const request = store.get(binding.key);
            const journal = store.get(journalKey(binding.key));
            const user = store.get('user');
            transaction.oncomplete = () => {
                try {
                    if (
                        journal.result !== undefined &&
                        !this.checkpointRetry.has(binding.key)
                    )
                        this.checkpointRetry.set(
                            binding.key,
                            Date.now() + 120_000
                        );
                    resolve(
                        foldJournal(
                            decodeProfileState(request.result, binding),
                            journal.result,
                            (user.result as { data?: UserData })?.data
                                ?.sources ?? []
                        )
                    );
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
        change: (state: ProfilePersonalState) => ProfilePersonalState,
        checkpoint?: Checkpoint
    ): Promise<ProfilePersonalState> {
        const binding = profileStateBinding(library, profile);
        return this.recoverPlayback(
            binding.key,
            checkpoint,
            () => this.saveWithRoom(() => this.mutateProfile(binding, change)),
            binding
        ) as Promise<ProfilePersonalState>;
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
            let next: ProfilePersonalState;
            let refusal: unknown;
            afterReads(
                store,
                [binding.key, journalKey(binding.key), 'user'],
                ([record, journal, user]) => {
                    try {
                        next = change(
                            foldJournal(
                                decodeProfileState(record, binding),
                                journal,
                                (user as { data?: UserData })?.data?.sources ??
                                    []
                            )
                        );
                        const encoded = encodeProfileState(next, binding);
                        // Synchronous put refusal is not a storage-quota commit failure.
                        try {
                            store.put(encoded, binding.key);
                            if (journal !== undefined)
                                store.delete(journalKey(binding.key));
                        } catch {
                            throw new Error('The save was refused.');
                        }
                    } catch (error) {
                        refusal = error;
                        transaction.abort();
                    }
                }
            );
            transaction.oncomplete = () => resolve(next);
            transaction.onabort = () =>
                reject(
                    refusal ??
                        transaction.error ??
                        new Error('The save was aborted.')
                );
        });
    }

    async write(
        data: UserData,
        checkpoint?: Checkpoint
    ): Promise<UserData | void> {
        return this.recoverPlayback('user', checkpoint, () =>
            this.saveWithRoom(() => this.put(data))
        ) as Promise<UserData>;
    }

    private async saveWithRoom<T>(save: () => Promise<T>): Promise<T> {
        try {
            return await save();
        } catch (error) {
            if (error instanceof ProfileStateError) throw error;
            // A private state store has its own byte limit. Evicting IndexedDB
            // catalogs cannot make room in it.
            if (this.openState) throw saveFailed(error);
            // Sources, settings and progress come before lists, which the
            // TV can download again. Browsers report a full TV only when the
            // save aborts, never as an exception of put().
            if (
                (error as Error | null)?.name !== 'QuotaExceededError' ||
                !(await this.makeRoom().catch(() => false))
            )
                throw saveFailed(error);
            return save().catch((failure) => {
                if (failure instanceof ProfileStateError) throw failure;
                throw saveFailed(failure);
            });
        }
    }
    private async put(data: UserData): Promise<UserData> {
        if (!this.db) await this.open();
        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction('state', 'readwrite');
            const store = transaction.objectStore('state');
            let next: UserData, refusal: unknown;
            afterReads(store, [journalKey('user')], ([journal]) => {
                try {
                    next = foldJournal(data, journal, data.sources);
                    store.put({ version: VERSION, data: next }, 'user');
                    if (journal !== undefined) store.delete(journalKey('user'));
                    transaction.oncomplete = () => resolve(next);
                } catch {
                    refusal = new Error('The save was refused.');
                    transaction.abort();
                }
            });
            transaction.onabort = () =>
                reject(
                    refusal ??
                        transaction.error ??
                        new Error('The save was aborted.')
                );
        });
    }
    private async recoverPlayback<T>(
        key: string,
        checkpoint: Checkpoint | undefined,
        save: () => Promise<T>,
        binding?: ProfileStateBinding
    ): Promise<T | ProfilePersonalState | UserData> {
        if (!checkpoint) {
            const result = await save();
            this.checkpointRetry.delete(key);
            return result;
        }
        const retryFull = Date.now() >= (this.checkpointRetry.get(key) ?? 0);
        if (retryFull) {
            try {
                const result = await save();
                this.checkpointRetry.delete(key);
                return result;
            } catch (error) {
                if (!(error instanceof SaveError) || !error.quota) throw error;
            }
        }
        const next = await this.saveJournal(key, checkpoint, binding);
        if (retryFull) this.checkpointRetry.set(key, Date.now() + 120_000);
        return next;
    }
    private async saveJournal(
        key: string,
        checkpoint: Checkpoint,
        binding?: ProfileStateBinding
    ): Promise<UserData | ProfilePersonalState> {
        if (!this.db) await this.open();
        return new Promise((resolve, reject) => {
            const transaction = this.db!.transaction('state', 'readwrite');
            const store = transaction.objectStore('state');
            let next: UserData | ProfilePersonalState;
            afterReads(
                store,
                [key, journalKey(key), 'user'],
                ([record, journal, user]) => {
                    try {
                        const saved = user as {
                            version?: number;
                            data?: UserData;
                        };
                        const data =
                            saved?.version === VERSION ? saved.data : undefined;
                        if (
                            !data ||
                            (binding &&
                                (data.library?.instanceId !==
                                    binding.instanceId ||
                                    data.library.url !==
                                        JSON.parse(binding.key)[1]))
                        )
                            throw new Error(
                                'No matching committed source settings.'
                            );
                        const state = binding
                            ? decodeProfileState(record, binding)
                            : hydrateUserData(data);
                        const current = foldJournal(
                            state,
                            journal,
                            data.sources
                        );
                        const source = data.sources.find(
                            (entry) =>
                                entry.id === checkpoint.progress.item.sourceId
                        );
                        if (
                            !source ||
                            checkpointFingerprint(source) !==
                                checkpoint.fingerprint
                        )
                            throw new Error('Playback source changed.');
                        next = applyCheckpoint(current, checkpoint.progress);
                        if (next !== current)
                            store.put(
                                appendJournal(
                                    journal,
                                    data.sources,
                                    checkpoint.progress,
                                    checkpoint.fingerprint
                                ),
                                journalKey(key)
                            );
                    } catch {
                        transaction.abort();
                    }
                }
            );
            transaction.oncomplete = () => resolve(next);
            transaction.onabort = () => reject(saveFailed());
        });
    }

    close() {
        this.db?.close();
        this.db = undefined;
    }
}
export { UserDataRepository } from './user-data-repository';
