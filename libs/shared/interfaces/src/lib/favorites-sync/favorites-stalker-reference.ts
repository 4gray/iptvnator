import {
    isStalkerInlineSeriesFlag,
    isStalkerRadioItem,
} from '../stalker-item.normalizer';
import type { StalkerPortalItem } from '../stalker-portal-item.interface';
import type { FavoriteReference } from './favorites-sync.contract';

function inlineSeriesNegative(value: unknown): boolean {
    if (value == null || value === false || value === 0) return true;
    if (typeof value !== 'string') return false;
    const normalized = value.trim().toLowerCase();
    return normalized === '' || normalized === '0' || normalized === 'false';
}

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
    const inlineSeries = isStalkerInlineSeriesFlag(item.series);
    const explicitSeries =
        category === 'series' ||
        item.series_id != null ||
        positive(item.is_series);
    const unsupportedInlineSeries =
        item.series !== undefined &&
        !Array.isArray(item.series) &&
        !inlineSeries &&
        !inlineSeriesNegative(item.series);
    if (unsupportedInlineSeries && !explicitSeries) return null;
    const lazySeries = positive(item.is_series) || inlineSeries;
    const series = explicitSeries || lazySeries || embeddedSeries;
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
