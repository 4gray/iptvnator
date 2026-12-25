import {
    readAppPlaylist,
    type AppPlaylistReadBridge,
} from '@iptvnator/shared/interfaces';
import type { PlaylistDocumentStore } from './playlist-storage-backend';

const stores = new WeakMap<PlaylistDocumentStore, PlaylistDocumentStore>();

/**
 * The Electron bridge as a document store whose playlist read goes through
 * the two-part read (`readAppPlaylist`) where the bridge offers it, so
 * every reader of the local store gets it without knowing. The bridge
 * object is frozen, so the store inherits everything else from it; one
 * store is kept per bridge object.
 */
export function withSplitPlaylistRead(
    bridge: PlaylistDocumentStore
): PlaylistDocumentStore {
    if ((bridge as AppPlaylistReadBridge).splitPlaylistReadEnabled !== true) {
        return bridge;
    }
    let store = stores.get(bridge);
    if (!store) {
        store = Object.create(bridge, {
            dbGetAppPlaylist: {
                value: (playlistId: string, operationId?: string) =>
                    readAppPlaylist(bridge, playlistId, operationId),
            },
        }) as PlaylistDocumentStore;
        stores.set(bridge, store);
    }
    return store;
}
