import type { Playlist } from './playlist.interface';
import {
    isM3uRecentlyViewedItem,
    type M3uRecentlyViewedItem,
    type PlaylistRecentlyViewedItem,
} from './playlist-recently-viewed.interface';
import { extractStalkerItemId } from './stalker-item.normalizer';

/** What a compact history write answers with: never the parsed catalog. */
export type M3uHistoryState = Pick<Playlist, '_id' | 'recentlyViewed'>;

const OPTIONAL_TEXT_FIELDS = [
    'channel_id',
    'poster_url',
    'tvg_id',
    'tvg_name',
    'group_title',
] as const;

export function assertM3uRecentlyViewedItem(
    value: unknown
): asserts value is M3uRecentlyViewedItem {
    const input = (value ?? {}) as Record<string, unknown>;
    const valid =
        isM3uRecentlyViewedItem(value) &&
        typeof input['id'] === 'string' &&
        typeof input['title'] === 'string' &&
        input['category_id'] === 'live' &&
        OPTIONAL_TEXT_FIELDS.every(
            (field) =>
                input[field] === undefined || typeof input[field] === 'string'
        );
    if (!valid) throw new Error('Invalid M3U history item');
}

function portalIdentity(value: unknown): string {
    const raw = String(value ?? '').trim();
    return raw.includes(':') ? raw.split(':')[0] : raw;
}

/**
 * Moves the watched channel to the front of the history, as the `touch`
 * action of `mutatePlaylistHistory` does for an M3U item: the first entry
 * with the same URL is replaced (its other fields survive), everything else
 * keeps its order. The input is not modified.
 */
export function touchM3uRecentlyViewed(
    current: readonly PlaylistRecentlyViewedItem[],
    item: M3uRecentlyViewedItem,
    nowIso: string
): PlaylistRecentlyViewedItem[] {
    const identity = String(item.url ?? item.id ?? '').trim();
    const existingIndex = current.findIndex((entry) =>
        isM3uRecentlyViewedItem(entry)
            ? String(entry.url ?? entry.id ?? '').trim() === identity
            : portalIdentity(extractStalkerItemId(entry ?? {})) ===
              portalIdentity(identity)
    );
    const existing = existingIndex >= 0 ? current[existingIndex] : null;
    return [
        { ...(existing ?? {}), ...item, added_at: nowIso },
        ...current.filter((_, index) => index !== existingIndex),
    ] as PlaylistRecentlyViewedItem[];
}
