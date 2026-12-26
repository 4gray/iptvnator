import { assertActivityToken } from '@iptvnator/shared/interfaces/activity-sync';
import {
    favoriteAddressKey,
    assertFavoriteLocalRecord,
    type FavoriteAddress,
    type FavoriteLocalRecord,
    type FavoriteLocalStore,
    type FavoritePending,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { IndexedDbSyncRecordStore } from '../source-sync/indexeddb-sync-record-store';

const STALE = Symbol('stale shared storage');
/** How long a tab waits for another tab's write before it goes on. */
const CATCH_UP_MS = 1000;
const CATCH_UP_STEP_MS = 10;

/** Separate opt-in DB; never upgrades, reads or migrates the source/legacy favorite DBs. */
export class IndexedDbFavoriteLocalStore
    extends IndexedDbSyncRecordStore<
        FavoriteAddress,
        FavoriteLocalRecord,
        FavoritePending
    >
    implements FavoriteLocalStore
{
    constructor(instanceId: string) {
        assertActivityToken(instanceId);
        super(instanceId, {
            databasePrefix: 'iptvnator-favorites-v1',
            label: 'Favorite',
            addressKey: favoriteAddressKey,
            assertRecord: assertFavoriteLocalRecord,
        });
    }

    /**
     * A short cross-renderer critical section around the contexts kept in
     * localStorage; no network or record writes inside.
     *
     * The lock alone does not order localStorage: a write reaches the other
     * tabs a moment later, so the next holder could still read the old
     * contexts and mint a second namespace for one source. Each write takes
     * the next revision, kept with the lock and behind the contexts in
     * localStorage. A holder that does not see the lock's revision yet lets
     * go and tries again. It goes on after CATCH_UP_MS, because a crash can
     * lose the last localStorage write.
     */
    async serialize<T>(change: () => T, contextsKey: string): Promise<T> {
        const revisionKey = `${contextsKey}:revision`;
        const deadline = Date.now() + CATCH_UP_MS;
        for (;;) {
            const result = await this.transaction<T | typeof STALE>(
                'context-lock',
                'readwrite',
                (current, store, key) => {
                    const locked = Number(current ?? 0);
                    const seen = Number(localStorage.getItem(revisionKey) ?? 0);
                    if (seen < locked && Date.now() < deadline) {
                        return STALE;
                    }
                    const before = localStorage.getItem(contextsKey);
                    const changed = change();
                    // Unchanged contexts must not notify the other tabs.
                    if (localStorage.getItem(contextsKey) !== before) {
                        const next = Math.max(locked, seen) + 1;
                        localStorage.setItem(revisionKey, String(next));
                        // Every row in this store has a pending count.
                        store.put({ record: next, pendingCount: 0 }, key);
                    }
                    return changed;
                }
            );
            if (result !== STALE) {
                return result as T;
            }
            await new Promise((resolve) =>
                setTimeout(resolve, CATCH_UP_STEP_MS)
            );
        }
    }
}
