import { InjectionToken, Signal } from '@angular/core';
import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { CatalogGenreFacet, CatalogGenreKey } from './catalog-genres';
import type {
    CatalogCardLanguage,
    CatalogLabelFacets,
    CatalogQuality,
} from './catalog-labels';
import type {
    PortalWatchState,
    PortalWatchStateFilter,
} from './portal-watch-state';

type PortalCatalogProvider = 'xtream' | 'stalker';

export type PortalCatalogSortMode =
    | 'date-desc'
    | 'date-asc'
    | 'name-asc'
    | 'name-desc'
    | 'rating-desc'
    | 'rating-asc'
    | 'provider';

export interface PortalCatalogPlaylistMeta {
    id: string;
    title?: string;
    portalUrl?: string;
    macAddress?: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
}

/**
 * What a catalog card shows about playback: a percent for the movie
 * progress capsule, and one shared watch state for the corner badge
 * (`resolvePortalWatchState` / `resolvePortalSeriesWatchState`).
 */
export interface PortalCatalogItemProgress {
    progress?: number;
    watchState?: PortalWatchState;
    /** Set on a card that stands for several versions of one film. */
    versionCount?: number;
    /** Formats those versions state (4K, FHD, HD), best first. */
    versionFormats?: readonly string[];
    /** The film's name when the row's own title names one format only. */
    title?: string;
    /** Year the row's title stated, where `title` leaves it out. */
    year?: number;
    /** Languages of the copies behind the card, the viewer's own first. */
    languages?: readonly CatalogCardLanguage[];
}

/**
 * The lab "Language and quality labels": what titles and categories state,
 * as filters above the grid.
 */
export interface PortalCatalogLabels {
    /** Off: no chips and no labels on cards. */
    readonly enabled: Signal<boolean>;
    /** The viewer's own languages, the preferred one first. */
    readonly ownLanguages: Signal<readonly string[]>;
    readonly facets: Signal<CatalogLabelFacets>;
    /** A language code, `LANGUAGE_NOT_STATED`, or null for every item. */
    readonly language: Signal<string | null>;
    readonly quality: Signal<CatalogQuality | null>;
    setLanguage(language: string | null): void;
    setQuality(quality: CatalogQuality | null): void;
}

/** Optional exclusion filter for server-paged catalogs; source totals stay raw. */
export interface PortalCatalogHideWatched {
    readonly enabled: Signal<boolean>;
    readonly loadState: Signal<
        'idle' | 'loading' | 'ready' | 'error' | 'retrying'
    >;
    readonly hasSnapshot: Signal<boolean>;
    readonly paused: Signal<boolean>;
    readonly resumeVersion: Signal<number>;
    setEnabled(value: boolean): void;
    retryPositions(): void;
    pauseAutomaticLoading(): void;
    continueLoading(): void;
}

/**
 * A catalog that can read one title back by its id, which lets the open
 * detail be named in the address and reopened from it.
 */
export interface PortalCatalogItemAddress<TItem, TSelectedItem> {
    /** False while titles cannot be read back (no local copy to ask). */
    readonly enabled: Signal<boolean>;
    /** The id the address carries for this detail; empty when it has none. */
    idOf(item: TSelectedItem | null | undefined): string;
    /** The list row behind the id, or `null` when it is not known. */
    resolve(id: string): Promise<TItem | null>;
}

export interface PortalCatalogFacade<
    TCategory = unknown,
    TItem = unknown,
    TSelectedItem = unknown,
> {
    readonly provider: PortalCatalogProvider;
    /** Arrival state may be consumed only after the destination portal is installed. */
    readonly routeReady?: Signal<boolean>;
    readonly contentType: Signal<string | null | undefined>;
    readonly selectedCategory: Signal<TCategory | null | undefined>;
    readonly paginatedContent: Signal<readonly TItem[] | undefined>;
    readonly selectedItem: Signal<TSelectedItem | null | undefined>;
    readonly isPaginatedContentLoading: Signal<boolean>;
    /**
     * Null while no provider category is selected and the catalog lists every
     * item; the view shows its own translated "All categories" title then.
     */
    readonly selectedCategoryTitle: Signal<string | null>;
    readonly categoryItemCount: Signal<number>;
    /**
     * True while items of a saved list are shown whose total is not known
     * yet; the view says the saved catalog is loading in place of a count.
     */
    readonly isItemCountPending?: Signal<boolean>;
    readonly contentSortMode: Signal<PortalCatalogSortMode | null>;
    readonly playlist: Signal<PortalCatalogPlaylistMeta | null>;
    /**
     * Infinite-scroll contract: the facade grows one continuous list via
     * `loadMore()`; the catalog view renders no paginator.
     */
    readonly hasMore: Signal<boolean>;
    /** True while an asynchronous append is in flight (tail spinner). */
    readonly isAppending: Signal<boolean>;
    /** True when the latest append failed; the tail shows a retry action. */
    readonly appendError: Signal<boolean>;
    /** First-page failure, distinct from a successfully empty category. */
    readonly contentError?: Signal<boolean>;
    retryContent?(): void;
    loadMore(): void;
    retryAppend(): void;
    /**
     * Scroll-position handoff for detail round-trips: the view saves the grid
     * offset when an item opens, and consumes it (the facade restores the
     * matching list window first) when the same list is shown again. Returns
     * null when the saved position no longer matches the current selection.
     */
    saveScrollPosition?(scrollTop: number): void;
    consumeSavedScrollPosition?(): number | null;
    /** Restore Stalker pages and scroll for a specific Similar return entry. */
    restoreCatalogSimilarReturn?(navigationId: number): void;
    /**
     * Optional IMDb-rating capability (Xtream VOD/series). Providers without
     * structured ratings (e.g. Stalker) leave these undefined, and the rating
     * sort options + minimum-rating filter hide themselves in the UI.
     */
    readonly supportsRatingSort?: boolean;
    readonly supportsProviderOrder?: boolean;
    /**
     * Optional: the only sort modes this provider can apply, e.g. a
     * server-sorted catalog. Unset offers every client-side mode, with
     * provider order only where `supportsProviderOrder` is set.
     */
    readonly sortModes?: readonly PortalCatalogSortMode[];
    readonly minRating?: Signal<number | null>;
    /**
     * Optional genre bar (Xtream movies/series): the genres of the current
     * list before the genre filter, with item counts, and the selected one.
     * Empty facets hide the bar.
     */
    readonly genreFacets?: Signal<readonly CatalogGenreFacet[]>;
    readonly genreFilter?: Signal<CatalogGenreKey | null>;
    setGenreFilter?(genre: CatalogGenreKey | null): void;
    /** Absent where the whole list is not in memory (Stalker). */
    readonly labels?: PortalCatalogLabels;
    /** Optional Movies-only watch status filter. Null selects every movie. */
    readonly supportsWatchStateFilter?: boolean;
    readonly watchStateFilter?: Signal<PortalWatchStateFilter>;
    readonly watchFilterLoadState?: Signal<
        'idle' | 'loading' | 'ready' | 'error'
    >;
    setWatchStateFilter?(value: PortalWatchStateFilter): void;
    retryWatchFilterPositions?(): void;
    readonly hideWatched?: PortalCatalogHideWatched;

    initialize(categoryId?: string | null): void;
    setSearchQuery?(query: string): void;
    clearSelectedItem(): void;
    setContentSortMode(mode: PortalCatalogSortMode): void;
    setMinRating?(value: number | null): void;
    selectItem(item: TItem): string[] | null;
    /**
     * Optional: re-fetches a selection that was injected from a stored
     * snapshot (navigation state, favorites) so stale embedded data —
     * e.g. a Stalker embedded-series episode list — is refreshed in the
     * background. No-op for providers whose selections are always fresh.
     */
    refreshSnapshotSelection?(): void;
    /** Absent where an inline detail has no address of its own. */
    readonly itemAddress?: PortalCatalogItemAddress<TItem, TSelectedItem>;
    getItemProgress(item: TItem): PortalCatalogItemProgress;
}

export interface StalkerPortalCatalogFacade<
    TCategory = unknown,
    TItem = unknown,
    TSelectedItem = unknown,
> extends PortalCatalogFacade<TCategory, TItem, TSelectedItem> {
    readonly provider: 'stalker';

    createLinkToPlayVod(
        cmd?: string,
        title?: string,
        thumbnail?: string
    ): Promise<void>;
    addToFavorites(item: Record<string, unknown>, onDone?: () => void): void;
    removeFromFavorites(favoriteId: string, onDone?: () => void): void;
    fetchMovieFileId(itemId: string): Promise<string | null>;
    /**
     * `linkFlags` carries the catalog row's `use_http_tmp_link` /
     * `use_load_balancing`; without it the portal is always asked for a
     * temporary link.
     *
     * The shape is spelled out rather than imported as `StalkerLinkFlagSource`
     * on purpose: this lib is `type:util`/`domain:portal-shared` and may not
     * depend on `portal-stalker-data-access` (`type:data-access`/`domain:stalker`)
     * — the Nx module-boundary rule rejects that edge.
     */
    fetchLinkToPlay(
        portalUrl: string,
        macAddress: string,
        cmd: string,
        series?: number,
        linkFlags?: {
            use_http_tmp_link?: unknown;
            use_load_balancing?: unknown;
        }
    ): Promise<string>;
    resolveVodPlayback(
        cmd?: string,
        title?: string,
        thumbnail?: string,
        startTime?: number
    ): Promise<ResolvedPortalPlayback>;
}

export const PORTAL_CATALOG_FACADE = new InjectionToken<PortalCatalogFacade>(
    'PORTAL_CATALOG_FACADE'
);
