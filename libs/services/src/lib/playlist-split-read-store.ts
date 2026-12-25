import type { AppPlaylistReadBridge } from '@iptvnator/shared/interfaces';
import type { PlaylistDocumentStore } from './playlist-storage-backend';

const stores = new WeakMap<PlaylistDocumentStore, PlaylistDocumentStore>();

/**
 * The Electron bridge as a document store whose playlist read goes through
 * the two-part read (`readAppPlaylist`) where the bridge offers it, so
 * every reader of the local store gets it without knowing. The bridge
 * object is frozen, so the store is a frozen copy of it with that one
 * method replaced. It is a plain object with its own properties like the
 * bridge, because source sync copies the local store with a spread. One
 * store is kept per bridge object. The read itself loads with the first
 * playlist read, so that startup does not carry it.
 */
export function withSplitPlaylistRead(
    bridge: PlaylistDocumentStore
): PlaylistDocumentStore {
    if ((bridge as AppPlaylistReadBridge).splitPlaylistReadEnabled !== true) {
        return bridge;
    }
    let store = stores.get(bridge);
    if (!store) {
        store = Object.freeze({
            ...bridge,
            dbGetAppPlaylist: async (
                playlistId: string,
                operationId?: string
            ) => {
                const { readAppPlaylist } =
                    await import('./playlist-split-read-join');
                return readAppPlaylist(bridge, playlistId, operationId);
            },
        });
        stores.set(bridge, store);
    }
    return store;
}
