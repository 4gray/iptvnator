import type { StalkerPortalItem } from './stalker-portal-item.interface';
import { isStalkerSeriesItem } from './stalker-item.normalizer';

/** Catalog identity for saved video rows, including pre-marker history. */
export function stalkerVodCatalog(
    item: StalkerPortalItem,
    fallback: 'vod' | 'series' = 'vod'
): 'vod' | 'series' {
    const recorded = item.favoriteContentType;
    if (recorded === 'vod' || recorded === 'series') return recorded;
    // The collection detail flow treats untyped episode markers as VOD.
    if (isStalkerSeriesItem(item)) return 'vod';
    const category = String(item.category_id ?? '')
        .trim()
        .toLowerCase();
    return category === 'series' ? 'series' : fallback;
}
