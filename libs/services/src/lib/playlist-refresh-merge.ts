import {
    carryM3uFavorites,
    carryM3uHistory,
    dbConfig,
    m3uAddressCarrier,
    PlaylistUpdateState,
    refreshM3uChannelVisibility,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { applySourceDefinition } from '@iptvnator/shared/interfaces/source-definition';
import {
    resolvePlaylistEpgSourceState,
    playlistRefreshMatchesSource,
    retainPlaylistRefreshSource,
} from '@iptvnator/shared/m3u-utils';
import { mutateIndexedDbPlaylist } from './source-sync/indexeddb-playlist-mutation';
import { inheritSourceRowSnapshot } from './source-sync/source-row-snapshot-context';

function carryChannelVisibility(current: Playlist, updated: Playlist) {
    const { channelVisibility } = current;
    const after = updated.playlist?.items;
    return after
        ? refreshM3uChannelVisibility(
              channelVisibility,
              current.playlist?.items ?? [],
              after,
              Date.now()
          )
        : channelVisibility;
}

export interface M3uFavoriteMove {
    from: string;
    to: string;
}

const favoriteMoves = new WeakMap<Playlist, M3uFavoriteMove[]>();

/**
 * The favorite addresses `mergeRefreshedPlaylist` moved while building
 * `merged`, for the stores that key a favorite by its address (folders).
 */
export function refreshedFavoriteMoves(merged: Playlist): M3uFavoriteMove[] {
    return favoriteMoves.get(merged) ?? [];
}

/** Favorites and history follow a channel whose address the provider changed. */
function carryChannelActivity(
    current: Playlist | undefined,
    updated: Playlist
) {
    const moves: M3uFavoriteMove[] = [];
    if (!current) return { moves };
    const { favorites, recentlyViewed } = current;
    const after = updated.playlist?.items;
    if (!after?.length) return { favorites, recentlyViewed, moves };
    // History entries carry their own title and group, so they can move
    // even when the saved channel list is empty.
    const carry = m3uAddressCarrier(current.playlist?.items ?? [], after);
    const follow = (from: string) => {
        const to = carry(from);
        if (to !== from) moves.push({ from, to });
        return to;
    };
    return {
        favorites: carryM3uFavorites(favorites, follow),
        recentlyViewed: carryM3uHistory(recentlyViewed, carry),
        moves,
    };
}

/** Refresh owns parsed content; the current row owns connection and device activity. */
export function mergeRefreshedPlaylist(
    currentPlaylist: Playlist | undefined,
    updatedPlaylist: Playlist,
    playlistId: string
): Playlist {
    if (
        currentPlaylist &&
        !playlistRefreshMatchesSource(currentPlaylist, updatedPlaylist)
    )
        return currentPlaylist;
    const autoImportEpg = currentPlaylist
        ? currentPlaylist.autoImportEpg
        : updatedPlaylist.autoImportEpg;
    const epgSourceState = resolvePlaylistEpgSourceState({
        autoImportEpg,
        detectedEpgUrls:
            updatedPlaylist.detectedEpgUrls ?? currentPlaylist?.detectedEpgUrls,
        enabledEpgUrls: updatedPlaylist.epgUrls ?? currentPlaylist?.epgUrls,
        manualEpgUrls:
            updatedPlaylist.manualEpgUrls ?? currentPlaylist?.manualEpgUrls,
        disabledEpgUrls:
            updatedPlaylist.disabledEpgUrls ?? currentPlaylist?.disabledEpgUrls,
    });

    const { moves, ...activity } = carryChannelActivity(
        currentPlaylist,
        updatedPlaylist
    );
    const merged = {
        ...currentPlaylist,
        ...updatedPlaylist,
        ...retainPlaylistRefreshSource(currentPlaylist),
        _id: playlistId,
        count:
            updatedPlaylist.playlist?.items?.length ??
            currentPlaylist?.count ??
            updatedPlaylist.count,
        updateDate: Date.now(),
        updateState: PlaylistUpdateState.UPDATED,
        ...(currentPlaylist
            ? {
                  hiddenStalkerCategories:
                      currentPlaylist.hiddenStalkerCategories,
                  channelVisibility: carryChannelVisibility(
                      currentPlaylist,
                      updatedPlaylist
                  ),
                  position: currentPlaylist.position,
              }
            : {}),
        ...activity,
        ...(autoImportEpg !== undefined ? { autoImportEpg } : {}),
        epgUrls: epgSourceState.epgUrls,
        detectedEpgUrls: epgSourceState.detectedEpgUrls,
        manualEpgUrls: epgSourceState.manualEpgUrls,
        disabledEpgUrls: epgSourceState.disabledEpgUrls,
        autoRefresh:
            currentPlaylist?.autoRefresh ?? updatedPlaylist.autoRefresh,
    };
    const accepted = currentPlaylist?.sourceSyncBase
        ? applySourceDefinition(currentPlaylist.sourceSyncBase, {
              ...merged,
              sourceSyncBase: currentPlaylist.sourceSyncBase,
              sourceSyncRevision: currentPlaylist.sourceSyncRevision,
          })
        : merged;
    const result = inheritSourceRowSnapshot(currentPlaylist, accepted);
    favoriteMoves.set(result, moves);
    return result;
}

/** A standalone refresh resolves only after the IndexedDB commit. */
export function persistIndexedDbPlaylistRefresh(
    playlistId: string,
    updatedPlaylist: Playlist
): Promise<Playlist> {
    return mutateIndexedDbPlaylist(dbConfig.name, playlistId, (current) => {
        if (!current) throw new Error('Playlist no longer exists');
        return mergeRefreshedPlaylist(current, updatedPlaylist, playlistId);
    });
}
