import {
    isStalkerAccountPlaylist,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

/**
 * `hasSearchIndex` is the desktop SQLite index, which also covers M3U
 * channels. A browser searches Xtream and Stalker portals only.
 */
export function isWorkspaceGlobalSearchablePlaylist(
    playlist: PlaylistMeta,
    hasSearchIndex = true
): boolean {
    if (playlist.serverUrl) {
        return true;
    }

    if (playlist.macAddress) {
        return isStalkerAccountPlaylist(playlist);
    }

    return (
        hasSearchIndex &&
        Boolean(
            playlist.filePath || playlist.url || Number(playlist.count ?? 0) > 0
        )
    );
}
