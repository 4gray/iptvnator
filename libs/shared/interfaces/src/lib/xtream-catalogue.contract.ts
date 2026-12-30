import type { PersonalScope } from './profiles/profile-scope';

/** Optional stored Xtream catalogue query on a server library. */
export const XTREAM_CATALOGUE_CAPABILITY = 'xtream-catalogue-v1';
export const XTREAM_CATALOGUE_WARM_ARTWORK_CAPABILITY =
    'xtream-catalogue-warm-artwork-v1';
/** Catalogue queries accept an effective category selection scope/revision. */
export const CATEGORY_SELECTION_CATALOGUE_CAPABILITY =
    'category-selection-catalogue-v1';
export const XTREAM_CATALOGUE_PAGE_SIZE = 40;
export const XTREAM_CATALOGUE_MAX_PAGE_SIZE = 100;
export type XtreamCatalogueKind = 'movie' | 'series' | 'live';
type XtreamCatalogueSort = 'recent' | 'title' | 'provider';
export interface XtreamCatalogueQuery {
    kind: XtreamCatalogueKind;
    sort: XtreamCatalogueSort;
    page: number;
    limit: number;
    q: string;
    category: string;
    refresh: boolean;
    /** Exact provider IDs for a bounded artwork lookup. */
    ids?: string[];
    /** Never start or wait for a provider index build. Exact IDs only. */
    cacheOnly?: true;
    /** Scoped category-selection clients send both verified scope and effective revision. */
    scope?: PersonalScope;
    categorySelectionEtag?: string;
}
export interface XtreamCataloguePage {
    items: Record<string, string | number>[];
    total: number;
    page: number;
    limit: number;
    categories: { id: string; name: string }[];
    /** Exact opaque playlist ETag verified by If-Match before and after the query. */
    sourceEtag: string;
    /** Effective category preference revision for an authenticated supported server. */
    categorySelectionEtag?: string;
    /** Stable for all pages of one index, changes after a successful rebuild. */
    revision: number;
    /** True only if a failed refresh reused the same verified source index. */
    stale?: true;
    lookup?: true;
    /** An index is not currently warm; this is not a negative item result. */
    uncached?: true;
}
