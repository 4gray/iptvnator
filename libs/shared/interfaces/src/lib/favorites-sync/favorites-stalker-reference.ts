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

type StalkerReference = Extract<FavoriteReference, { provider: 'stalker' }>;

function positiveSeriesFlag(value: unknown): boolean {
    return value === true || value === 1 || value === '1';
}

function resolveStalkerSeriesShape(item: StalkerPortalItem, category: string) {
    const embeddedSeries =
        Array.isArray(item.series) && item.series.length > 0;
    const inlineSeries = isStalkerInlineSeriesFlag(item.series);
    const explicitSeries =
        category === 'series' ||
        item.series_id != null ||
        positiveSeriesFlag(item.is_series);
    const unsupportedInlineSeries =
        item.series !== undefined &&
        !Array.isArray(item.series) &&
        !inlineSeries &&
        !inlineSeriesNegative(item.series);
    if (unsupportedInlineSeries && !explicitSeries) return null;

    const lazySeries = positiveSeriesFlag(item.is_series) || inlineSeries;
    return {
        series: explicitSeries || lazySeries || embeddedSeries,
        mode: embeddedSeries ? 'embedded' : lazySeries ? 'lazy' : 'regular',
    } as const;
}

function resolveStalkerFavoriteKind(
    item: StalkerPortalItem,
    category: string,
    series: boolean
): StalkerReference['kind'] | null {
    if (series) return 'series';
    if (
        isStalkerRadioItem({
            radio: item.radio,
            category_id: category,
            stream_type: item.stream_type,
        })
    )
        return 'radio';
    if (category === 'itv' || item.stream_type === 'live') return 'live';
    if (
        category === 'vod' ||
        item.movie_id != null ||
        item.stream_type === 'movie'
    )
        return 'movie';
    return null;
}

/** Ambiguous historical rows remain local; names and commands never establish identity. */
export function stalkerFavoriteReference(
    item: StalkerPortalItem
): StalkerReference | null {
    // Match extractStalkerItemId's precedence, without its synthetic display fallback.
    const id = [item.id, item.stream_id, item.series_id, item.movie_id].find(
        (value) => value != null && String(value).trim()
    );
    if (id == null) return null;
    const category = item.favoriteContentType ?? String(item.category_id ?? '');
    const shape = resolveStalkerSeriesShape(item, category);
    if (!shape) return null;
    const kind = resolveStalkerFavoriteKind(item, category, shape.series);
    if (!kind) return null;
    return {
        provider: 'stalker',
        kind,
        id: String(id).trim(),
        ...(shape.series ? { mode: shape.mode } : {}),
    };
}
