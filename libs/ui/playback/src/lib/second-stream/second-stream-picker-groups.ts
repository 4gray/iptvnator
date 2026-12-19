import {
    SECOND_STREAM_HISTORY,
    type SecondStreamChannel,
} from '@iptvnator/portal/shared/data-access';

/** Favorites and recent items group their channels by playlist. */
const isCollection = (source: string) =>
    !source || source === SECOND_STREAM_HISTORY;

/** The side list's heading: playlists in a collection, groups elsewhere. */
export const label = (source: string) =>
    isCollection(source) ? 'PLAYLISTS' : 'CHANNELS.GROUPS';

/**
 * Channels per side-list entry. Only a collection has every channel loaded;
 * a portal loads a group when it is opened, so a count there would be wrong
 * until then and none is given.
 */
export function counts(
    source: string,
    channels: readonly SecondStreamChannel[]
): Map<string, number> | null {
    if (!isCollection(source)) return null;
    const counts = new Map<string, number>();
    for (const row of channels)
        counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
    return counts;
}
