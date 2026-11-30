import type { Source } from '@iptvnator/tv/util';
import {
    pruneCatalogs,
    ResidentLists,
    type CatalogCache,
    type CatalogEntry,
    type CatalogStore,
} from './catalog-cache';
import {
    chunkOwner,
    listHeaders,
    openCatalogDatabase,
    readList,
    removeList,
    removeOrphans,
    usageShare,
    writeList,
} from './catalog-idb';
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
    async read(sourceId: string, part: string, fingerprint: string) {
        return readList(await this.open(), sourceId, part, fingerprint);
    }
    write(
        sourceId: string,
        part: string,
        fingerprint: string,
        { rows, savedAt }: CatalogEntry,
        abandoned: () => boolean = () => false
    ) {
        const key = JSON.stringify([sourceId, part]);
        if (this.full.has(key)) return Promise.resolve(false);
        return this.serial(async () => {
            const db = await this.open();
            // A write for a source the TV left stops before its next step,
            // keeping the previous copy and other sources' lists, and lets
            // its rows go. Each quota wait is a moment for the TV to leave.
            const stay = () => {
                if (abandoned())
                    throw new DOMException('The source changed.', 'AbortError');
            };
            const room = async (share: number) => {
                stay();
                const fits = await this.makeRoom(db, sourceId, share, stay);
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
                    rows,
                    () => room(STOP_SHARE)
                );
                return true;
            } catch (error) {
                if ((error as Error)?.name === 'QuotaExceededError')
                    this.full.add(key);
                throw error;
            }
        }).catch(() => false);
    }
    prune(keep: Map<string, string>) {
        // Queued behind writes, so chunks without a header come from an interrupted write.
        return this.serial(async () => {
            const db = await this.open();
            const live = new Set<string>();
            for (const header of await listHeaders(db)) {
                if (keep.get(header.sourceId) === header.fingerprint)
                    live.add(
                        chunkOwner([
                            header.sourceId,
                            header.part,
                            header.generation,
                        ])
                    );
                else await removeList(db, header.sourceId, header.part);
            }
            await removeOrphans(db, live);
        });
    }
    /**
     * Above `share`, deletes other sources' lists. Newer browsers free that
     * space at once; on Chromium 68 reported usage drops only after compaction,
     * so the write may wait for a later session. `stay` throws once the write
     * no longer belongs to the shown source, whose lists it must not delete.
     */
    private async makeRoom(
        db: IDBDatabase,
        sourceId: string,
        share: number,
        stay: () => void = () => undefined
    ) {
        const used = await usageShare();
        if (used <= share) return true;
        let removed = 0;
        for (const header of await listHeaders(db))
            if (header.sourceId !== sourceId) {
                stay();
                await removeList(db, header.sourceId, header.part);
                removed++;
            }
        const after = await usageShare();
        tvLog().warn(
            'storage',
            `Stored lists use ${Math.round(used * 100)}% of the space; removed ${removed} of other sources, now ${Math.round(after * 100)}%`
        );
        return after <= share;
    }
    private serial<T>(task: () => Promise<T>) {
        const run = this.queue.then(task);
        this.queue = run.catch(() => undefined);
        return run;
    }
    private open() {
        if (!this.db) {
            const opening: Promise<IDBDatabase> = openCatalogDatabase(() => {
                if (this.db === opening) this.db = undefined;
            });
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
        return window.localStorage.getItem(DISABLE_KEY) !== '1';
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
