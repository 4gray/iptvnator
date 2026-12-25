/**
 * Local copy of a Stalker catalog: the contract between the renderer crawl
 * and the database worker. Movies and series only; live channels already
 * have their own full list.
 */
export const STALKER_CATALOG_TYPES = ['vod', 'series'] as const;
export type StalkerCatalogType = (typeof STALKER_CATALOG_TYPES)[number];

export type StalkerCatalogStatus =
    /** Waiting for its turn or for the next run. */
    | 'queued'
    /** Being read; `nextPage` is where a resumed crawl continues. */
    | 'running'
    /** The user stopped it. */
    | 'stopped'
    /** Every page was read. */
    | 'complete'
    /** The portal refused (auth failure, rate limit). */
    | 'refused'
    /** A page kept failing for another reason. */
    | 'failed';

export interface StalkerCatalogTypeState {
    type: StalkerCatalogType;
    status: StalkerCatalogStatus;
    /** Number of the full pass the stored position belongs to. */
    run: number;
    nextPage: number;
    /** `total_items` as the portal last reported it. */
    total: number | null;
    /** Titles the current pass has stored so far. */
    loaded: number;
    /** Titles stored for this type, earlier passes included. */
    stored: number;
    /** ISO time the last full pass ended. */
    completedAt: string | null;
    /** ISO time of the last state change: for `complete`, the last refresh. */
    checkedAt?: string | null;
    /**
     * Stored titles per portal category id, once a full pass has ended;
     * titles without a category count under `''`.
     */
    categoryCounts?: Record<string, number>;
}

export interface StalkerCatalogItemWrite {
    providerId: string;
    title: string;
    categoryId: string | null;
    added: string | null;
    /** The portal's own row. */
    payload: unknown;
}

/** One stored page together with the position reached after it. */
export interface StalkerCatalogPageWrite {
    type: StalkerCatalogType;
    status: StalkerCatalogStatus;
    run: number;
    nextPage: number;
    total: number | null;
    items: StalkerCatalogItemWrite[];
    /**
     * With status `complete`: the pass ended early because it reached titles
     * the copy already holds, so the titles it did not meet are kept (and
     * count as met) instead of being removed, and the time of the last full
     * pass stays.
     */
    keepUnseen?: boolean;
}

export interface StalkerCatalogPageResult {
    success: boolean;
    /** How many of the page's titles an earlier pass had already stored. */
    known?: number;
}

/** How a listing of the local copy is ordered. */
type StalkerCatalogListingSort = 'added' | 'name';

/**
 * A category page read from the local copy instead of a title search: a
 * blank `term` then lists everything in the category.
 */
export interface StalkerCatalogListing {
    /** `*` is every category. */
    categoryId: string;
    sortBy: StalkerCatalogListingSort;
}

/** A search over the local copy; pages are numbered from 1. */
export interface StalkerCatalogSearchQuery {
    type: StalkerCatalogType;
    term: string;
    page: number;
    pageSize?: number;
    listing?: StalkerCatalogListing;
}

/** Matching titles as the portal's own rows, newest first by default. */
export interface StalkerCatalogSearchPage {
    items: unknown[];
    /** Every match, not only this page. */
    total: number;
}
