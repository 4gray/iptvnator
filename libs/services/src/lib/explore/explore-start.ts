import {
    normalizeTitleKeys,
    type PortalRecentItem,
} from '@iptvnator/shared/interfaces';

/** A start-screen card that is not a TMDB node yet: a title from history. */
export interface ExploreStartItem {
    /** Stable within the list. */
    readonly id: string;
    readonly title: string;
    readonly kind: 'movie' | 'tv';
    readonly year: string | null;
    readonly imageUrl: string | null;
    /** Known when the item's details page resolved one. */
    readonly tmdbId: number | null;
}

export const EXPLORE_HISTORY_LIMIT = 12;

/**
 * Recently watched movies and series as Explore starting points, newest
 * first, one card per title (the same series from two sources is one card).
 */
export function buildExploreHistoryItems(
    recent: readonly PortalRecentItem[],
    limit = EXPLORE_HISTORY_LIMIT
): ExploreStartItem[] {
    const seen = new Set<string>();
    const items: ExploreStartItem[] = [];
    for (const item of recent) {
        if (item.type !== 'movie' && item.type !== 'series') continue;
        const title = item.title?.trim();
        if (!title) continue;
        const kind = item.type === 'movie' ? 'movie' : 'tv';
        const key = `${kind}:${normalizeTitleKeys(title).base || title}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const tmdbId = Number(item.tmdb_id);
        items.push({
            id: key,
            title,
            kind,
            year: item.release_year ? String(item.release_year) : null,
            imageUrl: item.poster_url?.trim() || null,
            tmdbId: Number.isInteger(tmdbId) && tmdbId > 0 ? tmdbId : null,
        });
        if (items.length === limit) break;
    }
    return items;
}
