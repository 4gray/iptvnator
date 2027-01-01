import type { StalkerPortalItem } from './stalker-portal-item.interface';
import { isStalkerSeriesItem } from './stalker-item.normalizer';
import { firstProviderText } from './provider-metadata.util';
import type { TmdbMediaType } from './tmdb.interface';

/** A video match uses a portal-supplied ID, including older aliases. */
export function readStalkerVodId(
    item: Pick<StalkerPortalItem, 'id' | 'stream_id' | 'series_id' | 'movie_id'>
): string | undefined {
    return firstProviderText(
        item.id,
        item.stream_id,
        item.series_id,
        item.movie_id
    );
}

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

export function stalkerVodMediaType(
    item: { is_series?: unknown; series?: unknown },
    catalog: string
): TmdbMediaType {
    return catalog === 'series' || isStalkerSeriesItem(item) ? 'tv' : 'movie';
}
