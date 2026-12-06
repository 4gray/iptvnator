import type { Signal } from '@angular/core';
import type { Store } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import type { NotificationService } from '@iptvnator/services/notifications';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { showHiddenWithUndo } from '../category-lock-menu/show-hidden-with-undo';

function updateM3uHiddenGroupTitles(
    store: Store,
    playlistId: string,
    hiddenGroupTitles: readonly string[]
): void {
    store.dispatch(
        PlaylistActions.updatePlaylistMeta({
            playlist: {
                _id: playlistId,
                hiddenGroupTitles: [...hiddenGroupTitles],
            } as PlaylistMeta,
        })
    );
}

/**
 * Owns M3U group visibility changes for both the management dialog and the
 * right-click Hide action, keeping both paths on the same playlist-meta write.
 */
export interface M3uGroupVisibility {
    hide(groupTitle: string): void;
    replace(hiddenGroupTitles: readonly string[]): void;
}

export function createM3uGroupVisibility(
    activePlaylist: Signal<PlaylistMeta | null>,
    store: Store,
    notifications: NotificationService
): M3uGroupVisibility {
    const replace = (hiddenGroupTitles: readonly string[]): void => {
        const playlist = activePlaylist();
        if (!isM3uPlaylist(playlist)) {
            return;
        }
        updateM3uHiddenGroupTitles(store, playlist._id, hiddenGroupTitles);
    };

    const hide = (groupTitle: string): void => {
        const playlist = activePlaylist();
        if (!isM3uPlaylist(playlist)) {
            return;
        }

        const playlistId = playlist._id;
        const previousHiddenGroupTitles = [
            ...(playlist.hiddenGroupTitles ?? []),
        ];
        if (previousHiddenGroupTitles.includes(groupTitle)) {
            return;
        }

        updateM3uHiddenGroupTitles(store, playlistId, [
            ...previousHiddenGroupTitles,
            groupTitle,
        ]);
        showHiddenWithUndo(
            notifications,
            'CATEGORY_ACTIONS.GROUP_HIDDEN',
            groupTitle,
            () => {
                const currentPlaylist = activePlaylist();
                const currentHiddenGroupTitles =
                    isM3uPlaylist(currentPlaylist) &&
                    currentPlaylist._id === playlistId
                        ? (currentPlaylist.hiddenGroupTitles ??
                          previousHiddenGroupTitles)
                        : previousHiddenGroupTitles;

                updateM3uHiddenGroupTitles(
                    store,
                    playlistId,
                    currentHiddenGroupTitles.filter(
                        (title) => title !== groupTitle
                    )
                );
            }
        );
    };

    return { hide, replace };
}

function isM3uPlaylist(
    playlist: PlaylistMeta | null
): playlist is PlaylistMeta {
    return Boolean(playlist && !playlist.serverUrl && !playlist.macAddress);
}
