import { computed, Signal } from '@angular/core';
import { CollectionMode } from '@iptvnator/portal/shared/data-access';
import { APP_ICONS } from '@iptvnator/ui/components/app-icons';
import { StandbyMascot } from '@iptvnator/ui/state';

export interface CollectionModeLabels {
    readonly title: Signal<string>;
    readonly clearTooltipKey: Signal<string>;
    readonly emptyStateIcon: Signal<string>;
    readonly emptyStateTitleKey: Signal<string>;
    readonly emptyStateBodyKey: Signal<string>;
    /** The standby screen of a collection with nothing saved yet. */
    readonly emptyStateMascot: Signal<StandbyMascot>;
    readonly emptyStatePlateKey: Signal<string>;
    /** "This playlist" is empty; other sources may not be. */
    readonly playlistEmptyTitleKey: Signal<string>;
    readonly playlistEmptyBodyKey: Signal<string>;
}

/**
 * The copy a unified collection page shows for its mode. Favorites and
 * recently viewed share every control, so only these strings differ.
 */
export function createCollectionModeLabels(
    mode: Signal<CollectionMode>
): CollectionModeLabels {
    const byMode = <T>(favorites: T, recent: T): Signal<T> =>
        computed(() => (mode() === 'favorites' ? favorites : recent));

    return {
        title: byMode('PORTALS.FAVORITES', 'PORTALS.RECENTLY_VIEWED'),
        clearTooltipKey: byMode(
            'WORKSPACE.SHELL.CLEAR_FAVORITES_TYPE',
            'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_TYPE'
        ),
        emptyStateIcon: byMode<string>(
            APP_ICONS.favoriteOutline,
            'history_toggle_off'
        ),
        emptyStateTitleKey: byMode(
            'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_TITLE',
            'WORKSPACE.GLOBAL_RECENT.NO_ITEMS_TITLE'
        ),
        emptyStateBodyKey: byMode(
            'WORKSPACE.GLOBAL_FAVORITES.NO_ITEMS_BODY',
            'WORKSPACE.GLOBAL_RECENT.NO_ITEMS_BODY'
        ),
        emptyStateMascot: byMode<StandbyMascot>('favorites', 'history'),
        emptyStatePlateKey: byMode(
            'WORKSPACE.GLOBAL_FAVORITES.EMPTY_PLATE',
            'WORKSPACE.GLOBAL_RECENT.EMPTY_PLATE'
        ),
        playlistEmptyTitleKey: byMode(
            'WORKSPACE.GLOBAL_FAVORITES.PLAYLIST_EMPTY_TITLE',
            'WORKSPACE.GLOBAL_RECENT.PLAYLIST_EMPTY_TITLE'
        ),
        playlistEmptyBodyKey: byMode(
            'WORKSPACE.GLOBAL_FAVORITES.PLAYLIST_EMPTY_BODY',
            'WORKSPACE.GLOBAL_RECENT.PLAYLIST_EMPTY_BODY'
        ),
    };
}

/**
 * Confirmation copy for "clear the current tab". The message names what the
 * action reaches: the playlist scope removes this playlist's rows, the
 * global one every playlist's.
 */
export function resolveClearCollectionDialogKeys(
    mode: CollectionMode,
    isPlaylistScope: boolean
): { titleKey: string; messageKey: string } {
    if (mode === 'favorites') {
        return {
            titleKey: 'WORKSPACE.SHELL.CLEAR_FAVORITES_DIALOG_TITLE',
            messageKey: isPlaylistScope
                ? 'WORKSPACE.SHELL.CLEAR_FAVORITES_DIALOG_MESSAGE_PLAYLIST'
                : 'WORKSPACE.SHELL.CLEAR_FAVORITES_DIALOG_MESSAGE_ALL',
        };
    }

    return {
        titleKey: 'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_DIALOG_TITLE',
        messageKey: isPlaylistScope
            ? 'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_DIALOG_MESSAGE_PLAYLIST'
            : 'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_DIALOG_MESSAGE_ALL',
    };
}
