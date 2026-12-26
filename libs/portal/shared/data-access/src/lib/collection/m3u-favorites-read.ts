import { firstValueFrom } from 'rxjs';
import type { PlaylistsService } from '@iptvnator/services';
import type { FavoritesPlaylistBridge } from '@iptvnator/services/favorites-events';
import type { M3uFavoritesDocument } from '@iptvnator/shared/interfaces';

/**
 * Temporary rollback kill switch: set
 * `localStorage['iptvnator.m3uFavoritesRead'] = 'off'` to load the whole
 * playlist for its Favorites rows, as before. Scheduled for removal within
 * two releases.
 */
export const M3U_FAVORITES_READ_KILL_SWITCH_KEY = 'iptvnator.m3uFavoritesRead';

function isM3uFavoritesReadEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                M3U_FAVORITES_READ_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/**
 * The playlist's favorites with only their channels. `null` means: read the
 * whole playlist. A shared or profile projection needs all of it, also when
 * it was switched on while this read was under way.
 */
export async function readM3uFavoritesDocument(
    playlists: Pick<PlaylistsService, 'getM3uFavoritesDocument'>,
    favoriteSync: Pick<FavoritesPlaylistBridge, 'active'>,
    playlistId: string
): Promise<M3uFavoritesDocument | null> {
    if (favoriteSync.active() || !isM3uFavoritesReadEnabled()) return null;
    try {
        const document = await firstValueFrom(
            playlists.getM3uFavoritesDocument(playlistId)
        );
        return favoriteSync.active() ? null : document;
    } catch {
        return null;
    }
}
