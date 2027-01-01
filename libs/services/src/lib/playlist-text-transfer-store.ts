import type {
    AppPlaylistReadBridge,
    AppPlaylistWriteBridge,
    Playlist,
} from '@iptvnator/shared/interfaces';
import type { PlaylistDocumentStore } from './playlist-storage-backend';

const stores = new WeakMap<PlaylistDocumentStore, PlaylistDocumentStore>();

// Loaded with the first playlist read or save, so that startup does not
// carry the read and the save themselves.
const load = () => import('./playlist-text-transfer-join');

/**
 * The Electron bridge as a document store that hands a playlist's channels
 * over as text where the bridge offers it: its read goes through the
 * two-part read (`readAppPlaylist`) and its save through the save as text
 * (`writeAppPlaylist`), each under its own switch, so every reader and
 * writer of the local store gets them without knowing. The bridge object
 * is frozen, so the store is a frozen copy of it with those methods
 * replaced. It is a plain object with its own properties like the bridge,
 * because source sync copies the local store with a spread. One store is
 * kept per bridge object.
 */
export function withPlaylistTextTransfer(
    bridge: PlaylistDocumentStore
): PlaylistDocumentStore {
    const read =
        (bridge as AppPlaylistReadBridge).splitPlaylistReadEnabled === true;
    const write =
        (bridge as AppPlaylistWriteBridge).textPlaylistWriteEnabled === true;
    if (!read && !write) {
        return bridge;
    }
    let store = stores.get(bridge);
    if (!store) {
        store = Object.freeze({
            ...bridge,
            ...(read && {
                dbGetAppPlaylist: async (
                    playlistId: string,
                    operationId?: string
                ) =>
                    (await load()).readAppPlaylist(
                        bridge,
                        playlistId,
                        operationId
                    ),
            }),
            ...(write && {
                dbUpsertAppPlaylist: async (
                    playlist: Playlist,
                    operationId?: string
                ) =>
                    (await load()).writeAppPlaylist(
                        bridge,
                        playlist,
                        operationId
                    ),
            }),
        });
        stores.set(bridge, store);
    }
    return store;
}
