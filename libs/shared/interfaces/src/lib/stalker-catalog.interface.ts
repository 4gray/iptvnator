/**
 * Local copy of a Stalker catalog: the contract between the renderer crawl
 * and the database worker. Movies and series only; live channels already
 * have their own full list.
 */
export const STALKER_CATALOG_TYPES = ['vod', 'series'] as const;
export type StalkerCatalogType = (typeof STALKER_CATALOG_TYPES)[number];

/**
 * Category id of the titles a finished copy met for the first time in the
 * last `STALKER_CATALOG_NEW_DAYS` days. Portal ids are numbers or `*`.
 */
export const STALKER_CATALOG_NEW_CATEGORY_ID = '@new';
const STALKER_CATALOG_NEW_DAYS = 7;

/** Rows whose `first_seen` is at or after this ISO time count as new. */
export const stalkerCatalogNewSince = (now = Date.now()): string =>
    new Date(now - STALKER_CATALOG_NEW_DAYS * 86_400_000).toISOString();

/** Field the copy adds to a new title's row: when it first met it. */
export const STALKER_CATALOG_FIRST_SEEN_FIELD = 'iptvnator_first_seen';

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
    /** Like `categoryCounts`, for the new titles only. */
    newCounts?: Record<string, number>;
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
    /**
     * `*` is every category; `STALKER_CATALOG_NEW_CATEGORY_ID` the new
     * titles, newest first whatever `sortBy` says.
     */
    categoryId: string;
    sortBy: StalkerCatalogListingSort;
    /**
     * Categories left out (hidden or locked); used by the new titles and by
     * every genre question.
     */
    excludeCategoryIds?: string[];
    /**
     * Only titles whose genre text is one of these, as
     * `StalkerCatalogGenreText` lists them.
     */
    genreTexts?: string[];
}

/** A list of the local copy whose genres are asked for. */
export interface StalkerCatalogGenreQuery {
    type: StalkerCatalogType;
    term: string;
    listing: StalkerCatalogListing;
}

/** The portal's own genre text and how many titles of the list carry it. */
export type StalkerCatalogGenreText = readonly [text: string, titles: number];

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
