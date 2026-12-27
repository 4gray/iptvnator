import { computed, type Signal } from '@angular/core';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import type { ContentType } from '../../xtream-state';
import {
    ParentSelectionStoreLike,
    XtreamCategorySortMode,
    XtreamSelectionItem,
} from './with-selection.models';
const COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});
const parseRatingValue = (value: unknown): number | null => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string') {
        const parsed = Number.parseFloat(value.trim());
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};

/**
 * Numeric IMDb-style rating used for sorting/filtering. Mirrors the grid badge
 * (prefers `rating_imdb`, falls back to the generic `rating`), checking the
 * stream-list shape first and the nested `info` object as a fallback. Returns
 * null when no parseable rating exists.
 */
export const getNumericRating = (item: XtreamSelectionItem): number | null => {
    const info =
        item.info && !Array.isArray(item.info)
            ? (item.info as Record<string, unknown>)
            : null;
    const record = item as Record<string, unknown>;
    for (const field of ['rating_imdb', 'rating'] as const) {
        const direct = parseRatingValue(record[field]);
        if (direct !== null) {
            return direct;
        }
        const nested = info ? parseRatingValue(info[field]) : null;
        if (nested !== null) {
            return nested;
        }
    }
    return null;
};

/**
 * Filter VOD/series items by a minimum IMDb rating. Unrated items are excluded
 * while a threshold is active.
 */
export const filterByMinRating = (
    items: XtreamSelectionItem[],
    minRating: number | null
): XtreamSelectionItem[] => {
    if (minRating === null || minRating <= 0) {
        return items;
    }
    return items.filter((item) => {
        const rating = getNumericRating(item);
        return rating !== null && rating >= minRating;
    });
};

const getItemDate = (item: XtreamSelectionItem): number =>
    item.catalog_added ?? (Number.parseInt(item.added ?? '', 10) || 0) * 1000;

/** A refresh that merged into kept rows stores the position; else the row ID carries it. */
const importOrder = (item: XtreamSelectionItem): number =>
    Number(item.provider_order ?? item.id);

const compareImportOrder = (
    a: XtreamSelectionItem,
    b: XtreamSelectionItem
): number => importOrder(a) - importOrder(b) || Number(a.id) - Number(b.id);

export const sortByMode = (
    items: XtreamSelectionItem[],
    sortMode: XtreamCategorySortMode,
    sqliteCatalog = false
): XtreamSelectionItem[] => {
    if (sortMode === 'provider') {
        // SQLite imports assign local IDs in response order and a merging
        // refresh stores the position. The usual cache query orders by
        // date, while API-backed catalogs retain array order.
        return sqliteCatalog ? [...items].sort(compareImportOrder) : items;
    }

    if (sortMode === 'date-desc' || sortMode === 'date-asc') {
        const direction = sortMode === 'date-desc' ? -1 : 1;
        return [...items].sort((a, b) => {
            const byDate = direction * (getItemDate(a) - getItemDate(b));
            return byDate || (sqliteCatalog ? compareImportOrder(a, b) : 0);
        });
    }

    return [...items].sort((a, b) => {
        if (sortMode === 'rating-desc' || sortMode === 'rating-asc') {
            const ratingA = getNumericRating(a);
            const ratingB = getNumericRating(b);
            // Unrated items always sink to the bottom, regardless
            // of sort direction.
            if (ratingA === null || ratingB === null) {
                if (ratingA !== ratingB) {
                    return ratingA === null ? 1 : -1;
                }
            } else if (ratingA !== ratingB) {
                return sortMode === 'rating-desc'
                    ? ratingB - ratingA
                    : ratingA - ratingB;
            }
            // Equal ratings (or both unrated): alphabetical tiebreak.
            const ratingTitleA = a.title ?? a.name ?? '';
            const ratingTitleB = b.title ?? b.name ?? '';
            return COLLATOR.compare(ratingTitleA, ratingTitleB);
        }

        const titleA = a.title ?? a.name ?? '';
        const titleB = b.title ?? b.name ?? '';
        const byName = COLLATOR.compare(titleA, titleB);
        return sortMode === 'name-asc' ? byName : -byName;
    });
};

const filterBySearchTerm = (
    items: XtreamSelectionItem[],
    searchTerm: string
): XtreamSelectionItem[] => {
    const normalized = foldSearchText(searchTerm.trim());
    if (!normalized) {
        return items;
    }

    return items.filter((item) => {
        const title = (item.title ?? item.name ?? '').toString();
        return foldSearchText(title).includes(normalized);
    });
};

const buildCountMap = (streams: XtreamSelectionItem[]): Map<number, number> => {
    const countMap = new Map<number, number>();
    for (const item of streams) {
        const catId = Number(item.category_id);
        if (!isNaN(catId)) {
            countMap.set(catId, (countMap.get(catId) || 0) + 1);
        }
    }
    return countMap;
};

export interface CatalogRefinement {
    readonly categoryType: 'live' | 'vod' | 'series';
    readonly categoryId: number | null;
    readonly searchTerm: string;
    readonly sortMode: XtreamCategorySortMode;
    readonly minRating: number | null;
    readonly persistentCatalog: boolean;
    /** Items of visible categories of the selected type */
    readonly visible: () => XtreamSelectionItem[];
    /** `visible` in the selected order, memoized by the caller */
    readonly sorted: () => XtreamSelectionItem[];
}

/**
 * The selected category's items after search, rating and sort. The genre bar
 * counts this list, then filters it by the selected genre.
 */
export function refineCatalogContent(
    refinement: CatalogRefinement
): XtreamSelectionItem[] {
    const { categoryId, categoryType, searchTerm } = refinement;
    const inCategory = () =>
        refinement
            .visible()
            .filter((item) => Number(item.category_id) === categoryId);

    if (categoryType === 'live') {
        return filterBySearchTerm(
            categoryId ? inCategory() : refinement.sorted(),
            searchTerm
        );
    }

    const { minRating, sortMode } = refinement;
    const filtered = filterByMinRating(
        filterBySearchTerm(
            categoryId ? inCategory() : refinement.sorted(),
            searchTerm
        ),
        minRating
    );
    return categoryId || searchTerm || minRating
        ? sortByMode(filtered, sortMode, refinement.persistentCatalog)
        : filtered;
}

/**
 * Items per category, one map per content type. Each recomputes only when
 * its own streams change, so switching tabs never scans a whole catalog.
 */
export const createItemCounts = (
    store: object,
    visibleLive: Signal<XtreamSelectionItem[]>
): Record<ContentType, Signal<Map<number, number>>> => {
    const parent: ParentSelectionStoreLike = store;
    return {
        live: computed(() => buildCountMap(visibleLive())),
        vod: computed(() => buildCountMap(parent.vodStreams?.() || [])),
        series: computed(() => buildCountMap(parent.serialStreams?.() || [])),
    };
};
