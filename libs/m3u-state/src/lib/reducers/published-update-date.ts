import type { Playlist } from '@iptvnator/shared/interfaces';

/**
 * Content that is already saved keeps the date it was saved with, so a
 * reader can tell from the store whether it holds the stored channels. Any
 * other update is only on its way to storage and is dated now.
 */
export function publishedUpdateDate(action: {
    readonly playlist: Playlist;
    readonly persist?: boolean;
    readonly catalogOnly?: boolean;
}): number {
    const saved = action.persist === false || action.catalogOnly === true;
    return (saved && action.playlist.updateDate) || Date.now();
}
