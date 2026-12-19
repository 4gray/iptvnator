import {
    getXtreamPendingRestoreStorageKey,
    normalizeXtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces/xtream-restore-state';
import { sourceProfileStorageKey } from './source-sync/source-profile-storage';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Favorites');

type FavoriteRestoreSupport = Partial<
    Pick<ElectronBridgeApi, 'dbReplaceAllPlaybackPositions'>
>;

/** Parked archives must not bypass the restore-only atomic replacement preflight. */
export function assertXtreamFavoriteRestoreSupported(
    bridge: FavoriteRestoreSupport
): void {
    if (typeof bridge.dbReplaceAllPlaybackPositions !== 'function') {
        throw new Error('Playback position replacement method is unavailable');
    }
}

/** Reads must recover older parked favorites without entering a network bootstrap. */
export async function materializePendingXtreamFavorites(
    bridge: Pick<
        ElectronBridgeApi,
        'dbGetPlaylist' | 'dbRestoreXtreamFavorites'
    > &
        FavoriteRestoreSupport,
    playlistId?: string,
    failureMode: 'throw' | 'continue' = 'throw'
): Promise<void> {
    const prefix = sourceProfileStorageKey(
        getXtreamPendingRestoreStorageKey('')
    );
    let ids: string[];
    try {
        ids = playlistId
            ? [playlistId]
            : Array.from({ length: localStorage.length }, (_, index) =>
                  localStorage.key(index)
              )
                  .filter(
                      (key): key is string =>
                          key !== null && key.startsWith(prefix)
                  )
                  .map((key) => key.slice(prefix.length));
    } catch (error) {
        if (failureMode === 'throw') throw error;
        logger.warn('Pending favorites storage could not be read.');
        return;
    }
    for (const id of ids) {
        try {
            const raw = localStorage.getItem(`${prefix}${id}`);
            if (!raw) continue;
            let parsed: unknown;
            try {
                parsed = JSON.parse(raw);
            } catch {
                continue;
            }
            const state = normalizeXtreamPendingRestoreState(parsed);
            if (!state.favorites.length) continue;
            // Old localStorage can outlive deletion of its owning SQLite playlist.
            // Never recreate a playlist or let an orphan block other saved entries.
            const playlist = await bridge.dbGetPlaylist(id);
            if (!playlist || playlist.type !== 'xtream') continue;
            assertXtreamFavoriteRestoreSupported(bridge);
            const result = await bridge.dbRestoreXtreamFavorites(
                id,
                state.favorites,
                state.favoritesRestoreId
            );
            if (!result.success)
                throw new Error('Recovering saved favorites failed.');
        } catch (error) {
            if (failureMode === 'throw') throw error;
            // Keep pending state for retry while ordinary reads show healthy data.
            logger.warn('A pending favorites conversion could not complete.');
        }
    }
}
