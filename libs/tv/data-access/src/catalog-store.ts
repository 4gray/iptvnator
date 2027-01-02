import { tvStorageKey, type Source } from '@iptvnator/tv/util';
import {
    pruneCatalogs,
    ResidentLists,
    type CatalogCache,
    type CatalogEntry,
    type CatalogStore,
} from './catalog-cache';
import {
    deleteLegacyLists,
    deleteStoredLists,
    listHeaders,
    openCatalogDatabase,
    readList,
    removeList,
    removeOrphans,
    usageShare,
    writeList,
} from './catalog-idb';
import { PendingRows } from './catalog-chunks';
import { tvLog } from './tv-log';

/** A list write starts only below this share of the origin quota. */
const START_SHARE = 0.8;
/** A running write stops here, keeping the previous copy, so viewing data keeps room. */
const STOP_SHARE = 0.9;
const DISABLE_KEY = 'iptvnator.tv.disableCatalogStorage';

/** Whole lists in their own database, so they never share a transaction with viewing data. */
export class IndexedDbCatalogStore implements CatalogStore {
    private db?: Promise<IDBDatabase>;
    private queue: Promise<unknown> = Promise.resolve();
    /** Lists that did not fit are tried again only after the app restarts. */
    private full = new Set<string>();
    /** Counts deletions of every list; a quota answer from before one is stale. */
    private resets = 0;
    /** Deletions of every list still running; no list may be saved meanwhile. */
    private clearing = 0;
    private legacy?: Promise<'removed' | 'absent' | 'failed'>;
    /** Whether deleting the lists of the earlier layout has finished. */
    private legacyDone = false;
    async read(
        sourceId: string,
        part: string,
        fingerprint: string,
        signal?: AbortSignal
    ) {
        return readList(await this.open(), sourceId, part, fingerprint, signal);
    }
    write(
        sourceId: string,
        part: string,
        fingerprint: string,
        entry: CatalogEntry,
        abandoned?: AbortSignal
    ) {
        const key = JSON.stringify([sourceId, part]);
        if (this.full.has(key) || abandoned?.aborted)
            return Promise.resolve(false);
        const savedAt = entry.savedAt;
        // Only `pending` holds the rows: when the TV leaves the source they go
        // and the caller is answered at once, even while a chunk or the
        // cleanup is still being written; the next queued write waits for it.
        const pending = new PendingRows(entry.rows);
        let leave!: () => void;
        const left = new Promise<boolean>((resolve) => {
            leave = () => {
                pending.release();
                resolve(false);
            };
        });
        abandoned?.addEventListener('abort', leave);
        const writing = this.serial(async () => {
            const resets = this.resets;
            const db = await this.open();
            // A write for a source the TV left stops before its next step,
            // keeping the previous copy and other sources' lists. Each quota
            // wait is a moment for the TV to leave. A write that meets a
            // deletion of every list stops the same way and keeps nothing.
            const stay = () => {
                if (abandoned?.aborted)
                    throw new DOMException('The source changed.', 'AbortError');
                if (this.clearing || resets !== this.resets)
                    throw new DOMException(
                        'Stored lists were deleted.',
                        'AbortError'
                    );
            };
            const room = async (share: number) => {
                stay();
                const fits = await this.makeRoom(
                    db,
                    sourceId,
                    part,
                    share,
                    stay
                );
                stay();
                return fits;
            };
            try {
                if (!(await room(START_SHARE)))
                    throw new DOMException(
                        'Too little space for stored lists.',
                        'QuotaExceededError'
                    );
                await writeList(
                    db,
                    { sourceId, part, fingerprint, savedAt },
                    pending,
                    () => room(STOP_SHARE),
                    stay
                );
                // A list that fits again may be saved again.
                this.full.delete(key);
                return true;
            } catch (error) {
                // A source the TV left does not decide whether its list fits,
                // nor does space measured before every list was deleted.
                if (
                    (error as Error)?.name === 'QuotaExceededError' &&
                    !abandoned?.aborted &&
                    resets === this.resets
                )
                    this.full.add(key);
                throw error;
            }
        }).catch(() => false);
        void writing.then(() => {
            abandoned?.removeEventListener('abort', leave);
            pending.release();
        });
        return Promise.race([writing, left]);
    }
    prune(keep: Map<string, string>) {
        // Queued behind writes, so a list database no header names comes from an interrupted write.
        return this.serial(async () => {
            const db = await this.open();
            const live = new Set<string>();
            for (const header of await listHeaders(db)) {
                if (keep.get(header.sourceId) === header.fingerprint)
                    live.add(header.generation);
                else await removeList(db, header.sourceId, header.part);
            }
            await removeOrphans(db, live);
        });
    }
    /**
     * Above `share`, deletes other sources' lists, then this list's previous
     * copy, which the write replaces anyway. Each list has a database of its
     * own, so that space is free at once. `stay` throws once the write no
     * longer belongs to the shown source, whose lists it must not delete.
     */
    private async makeRoom(
        db: IDBDatabase,
        sourceId: string,
        part: string,
        share: number,
        stay: () => void = () => undefined
    ) {
        const used = await usageShare();
        if (used <= share) return true;
        let removed = 0;
        const headers = await listHeaders(db);
        for (const header of headers)
            if (header.sourceId !== sourceId) {
                await removeList(db, header.sourceId, header.part, stay);
                removed++;
            }
        let after = await usageShare();
        let replaced = '';
        if (
            after > share &&
            headers.some((h) => h.sourceId === sourceId && h.part === part)
        ) {
            await removeList(db, sourceId, part, stay);
            replaced = ' and this list’s previous copy';
            after = await usageShare();
        }
        tvLog().warn(
            'storage',
            `Stored lists use ${Math.round(used * 100)}% of the space; removed ${removed} of other sources${replaced}, now ${Math.round(after * 100)}%`
        );
        return after <= share;
    }
    private serial<T>(task: () => Promise<T>) {
        const run = this.queue.then(task);
        this.queue = run.catch(() => undefined);
        return run;
    }
    /** Deletes every stored list now; a write running meanwhile stops and keeps nothing. */
    clear() {
        this.resets++;
        this.clearing++;
        this.full.clear();
        // Opening the store deletes lists in the earlier layout first; when
        // that is still to come or running, the space it frees counts too.
        const legacyPending = !this.legacyDone;
        return this.open()
            .catch(() => undefined)
            .then(async (open) => {
                const legacy =
                    legacyPending && (await this.legacy) === 'removed';
                return (await deleteStoredLists(open)) || legacy;
            })
            .catch(() => false)
            .then((freed) => {
                // A write that measured the space while the deletion ran saw it full.
                this.resets++;
                this.clearing--;
                this.full.clear();
                return freed;
            });
    }
    private open() {
        if (!this.db) {
            // Lists saved in the earlier format go once, freeing their space at once.
            if (!this.legacy)
                this.legacy = deleteLegacyLists().then((outcome) => {
                    this.legacyDone = true;
                    return outcome;
                });
            const opening: Promise<IDBDatabase> = this.legacy.then(() =>
                openCatalogDatabase(() => {
                    if (this.db === opening) this.db = undefined;
                })
            );
            opening.catch(() => {
                if (this.db === opening) this.db = undefined;
            });
            this.db = opening;
        }
        return this.db;
    }
}

let shared: CatalogCache | null | undefined;

function storageEnabled() {
    if (typeof indexedDB === 'undefined' || typeof window === 'undefined')
        return false;
    try {
        return window.localStorage.getItem(tvStorageKey(DISABLE_KEY)) !== '1';
    } catch {
        return true;
    }
}

/** The TV's stored lists, or none where IndexedDB is missing or the switch turns them off. */
export function defaultCatalogCache(): CatalogCache | undefined {
    if (shared === undefined)
        shared = storageEnabled()
            ? {
                  store: new IndexedDbCatalogStore(),
                  resident: new ResidentLists(),
              }
            : null;
    return shared ?? undefined;
}

export function pruneStoredCatalogs(sources: Source[]) {
    return pruneCatalogs(defaultCatalogCache(), sources);
}

/**
 * Gives the stored lists' space to viewing data when a save finds the TV
 * full: they can be downloaded again, sources and settings cannot. True when
 * the space was freed.
 */
export async function freeStoredCatalogs() {
    if (typeof indexedDB === 'undefined') return false;
    const cache = defaultCatalogCache();
    const store = cache?.store;
    const freed =
        store instanceof IndexedDbCatalogStore
            ? await store.clear()
            : await deleteStoredLists();
    cache?.resident.unsaveAll();
    tvLog().warn(
        'storage',
        freed
            ? 'The TV was full: stored lists were removed so your change could be saved'
            : 'The TV was full and stored lists could not be removed'
    );
    return freed;
}
