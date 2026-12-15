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

    /** A short cross-renderer critical section; no network or record writes inside. */
    serialize<T>(change: () => T): Promise<T> {
        return this.transaction('context-lock', 'readwrite', change);
    }
}
