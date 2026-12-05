import {
    isStalkerInlineSeriesFlag,
    isStalkerRadioItem,
} from '../stalker-item.normalizer';
import type { StalkerPortalItem } from '../stalker-portal-item.interface';
import type { FavoriteReference } from './favorites-sync.contract';
/** Ambiguous historical rows remain local; names and commands never establish identity. */
export function stalkerFavoriteReference(
    item: StalkerPortalItem
): Extract<FavoriteReference, { provider: 'stalker' }> | null {
    // Match extractStalkerItemId's precedence, without its synthetic display fallback.
    const id = [item.id, item.stream_id, item.series_id, item.movie_id].find(
        (value) => value != null && String(value).trim()
    );
    if (id == null) return null;
    const category = item.favoriteContentType ?? String(item.category_id ?? '');
    const positive = (value: unknown) =>
        value === true || value === 1 || value === '1';
    const embeddedSeries =
        Array.isArray(item.series) && item.series.length > 0;
    const lazySeries =
        positive(item.is_series) || isStalkerInlineSeriesFlag(item.series);
    const series =
        category === 'series' ||
        item.series_id != null ||
        lazySeries ||
        embeddedSeries;
    const kind = series
        ? 'series'
        : isStalkerRadioItem({
                radio: item.radio,
                category_id: category,
                stream_type: item.stream_type,
            })
          ? 'radio'
          : category === 'itv' || item.stream_type === 'live'
            ? 'live'
            : category === 'vod' ||
                item.movie_id != null ||
                item.stream_type === 'movie'
              ? 'movie'
              : null;
    if (!kind) return null;
    const mode = embeddedSeries
        ? 'embedded'
        : lazySeries
          ? 'lazy'
          : 'regular';
    return {
        provider: 'stalker',
        kind,
        id: String(id).trim(),
        ...(series ? { mode } : {}),
    };
}
