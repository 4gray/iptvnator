import { toXtreamRecentlyAddedTimestamp } from './xtream-recently-added.utils';

// Imported through @iptvnator/shared/interfaces/xtream-catalog-timestamp and
// kept out of the eager interfaces barrel, so it stays off the initial bundle.
/** Catalog recency from a provider row or a cached catalog item. */
export function xtreamCatalogTimestamp(
    raw: { readonly added?: unknown; readonly last_modified?: unknown },
    series: boolean,
    nowMs = Date.now()
): number {
    const candidates = series ? [raw.added, raw.last_modified] : [raw.added];
    for (const value of candidates) {
        let date = value;
        if (
            typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(value)
        )
            date = Date.parse(value.replace(' ', 'T'));
        const timestamp = toXtreamRecentlyAddedTimestamp(date, nowMs);
        if (timestamp) return timestamp;
    }
    return 0;
}
