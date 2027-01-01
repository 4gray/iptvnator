import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    DestroyRef,
    Injectable,
    Provider,
    computed,
    inject,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    buildStalkerSelectedVodItem,
    isStalkerInlineSeriesFlag,
    isStalkerSeriesFlag,
    processItemUrls,
    StalkerLinkFlagSource,
    StalkerVodSource,
    stalkerCategoryLabelText,
} from '@iptvnator/portal/stalker/data-access';
import {
    isStalkerCatalogSortMode,
    STALKER_CATALOG_SORT_MODES,
    StalkerStore,
} from '@iptvnator/portal/stalker/data-access/store';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    CatalogGenreKey,
    PortalCatalogItemProgress,
    PortalCatalogPlaylistMeta,
    PortalCatalogSortMode,
    PORTAL_CATALOG_FACADE,
    StalkerPortalCatalogFacade,
} from '@iptvnator/portal/shared/util';
import { createStalkerCatalogItemAddress } from './stalker-catalog-item-address';
import { createStalkerCatalogPositions } from './stalker-catalog-positions';
import { createStalkerCatalogWatchFilter } from './stalker-catalog-watch-filter';
import { StalkerWorkspaceRouteSession } from './stalker-workspace-route-session.service';
import {
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import { stalkerNewTitleCaptions } from './stalker-new-title-captions';

const SORT_STORAGE_KEY = 'stalker-category-sort-mode';

@Injectable()
export class StalkerCatalogFacadeService implements StalkerPortalCatalogFacade<
    Record<string, unknown>,
    StalkerVodSource,
    StalkerVodSource
> {
    private readonly stalkerStore = inject(StalkerStore);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly positions = createStalkerCatalogPositions(
        this.stalkerStore
    );
    readonly hideWatched = createStalkerCatalogWatchFilter(
        this.stalkerStore,
        this.positions
    );

    readonly itemAddress = createStalkerCatalogItemAddress(this.stalkerStore);

    readonly provider = 'stalker' as const;
    readonly routeReady = inject(StalkerWorkspaceRouteSession).isReady;
    readonly contentType = this.stalkerStore.selectedContentType;
    readonly selectedCategory = this.stalkerStore.getSelectedCategory;
    private readonly showsNewTitles = computed(
        () =>
            this.stalkerStore.selectedCategoryId() ===
            STALKER_CATALOG_NEW_CATEGORY_ID
    );
    /** The new titles carry their category and when they arrived. */
    readonly paginatedContent = computed(() => {
        const items = this.hideWatched.items();
        if (!this.showsNewTitles()) return items;
        this.languageTick();
        return stalkerNewTitleCaptions(
            items,
            this.stalkerStore.getAllCategoriesForSelectedType(),
            this.translate.currentLang || this.translate.defaultLang
        );
    });
    readonly selectedItem = this.stalkerStore.selectedItem;
    /**
     * The store's loading flag covers every portal page; the grid skeleton
     * belongs to the first page only — appends surface as the tail spinner.
     */
    readonly isPaginatedContentLoading = computed(
        () =>
            (this.stalkerStore.isPaginatedContentLoading() ||
                this.stalkerStore.isContentRetrying()) &&
            this.stalkerStore.page() === 0
    );
    readonly isAppending = computed(
        () =>
            ((this.stalkerStore.isPaginatedContentLoading() ||
                this.stalkerStore.isContentRetrying()) &&
                this.stalkerStore.page() > 0) ||
            this.hideWatched.scanning()
    );
    readonly hasMore = this.stalkerStore.hasMoreContent;
    readonly appendError = this.stalkerStore.hasContentAppendError;
    readonly contentError = computed(
        () =>
            Boolean(this.stalkerStore.isPaginatedContentFailed()) &&
            !this.isPaginatedContentLoading()
    );

    retryContent(): void {
        void this.stalkerStore.retryContentPage();
    }
    /** Scroll offsets per list identity for inline-detail round trips. */
    private readonly savedScrollPositions = new Map<string, number>();
    private similarReturnScroll: {
        navigationId: number;
        key: string;
        scrollTop: number;
    } | null = null;
    readonly selectedCategoryTitle = computed(() => {
        // No category means every item: the view supplies that title.
        if (!this.stalkerStore.selectedCategoryId()) {
            return null;
        }
        // The store's every-item genre is named by a key, translated in the
        // current language; the tick re-runs this after a switch.
        this.languageTick();
        return stalkerCategoryLabelText(
            this.stalkerStore.getSelectedCategoryLabel(),
            (key) => this.translate.instant(key)
        );
    });
    readonly categoryItemCount = computed(() => this.stalkerStore.totalCount());
    /**
     * Portals order movie and series pages on the server, so the menu offers
     * only the orders a portal knows: newest first, name A-Z and its own.
     */
    readonly sortModes = STALKER_CATALOG_SORT_MODES;
    readonly contentSortMode = computed<PortalCatalogSortMode | null>(() => {
        const type = this.contentType();
        // The new titles keep one order: the latest arrival first.
        return (type === 'vod' || type === 'series') && !this.showsNewTitles()
            ? this.stalkerStore.contentSortMode()
            : null;
    });
    /** Offered while the local copy serves the list; see the store. */
    readonly genreFacets = this.stalkerStore.genreFacets;
    readonly genreFilter = this.stalkerStore.activeGenre;
    readonly playlist = computed<PortalCatalogPlaylistMeta | null>(() => {
        const playlist = this.stalkerStore.currentPlaylist();
        if (!playlist?._id) {
            return null;
        }

        return {
            id: playlist._id,
            title: playlist.title ?? 'Stalker Portal',
            portalUrl: playlist.portalUrl,
            macAddress: playlist.macAddress,
            userAgent: playlist.userAgent,
            referer: playlist.referrer,
            origin: playlist.origin,
        };
    });

    constructor() {
        inject(DestroyRef).onDestroy(
            observeActivityChanges(() => {
                const id = this.playlist()?.id;
                if (id) void this.refreshPositions(id).catch(() => undefined);
            })
        );
    }

    initialize(categoryId?: string | null): void {
        const savedSortMode = localStorage.getItem(SORT_STORAGE_KEY);
        if (isStalkerCatalogSortMode(savedSortMode)) {
            this.stalkerStore.setContentSortMode(savedSortMode);
        }
        this.clearSelectedItem();
        // The retained facade also returns from collections, whose watched
        // toggles and inline playback write persistence outside this snapshot.
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        if (playlistId)
            void this.positions.refresh(playlistId).catch(() => undefined);
        if (categoryId) {
            this.stalkerStore.setSelectedCategory(categoryId);
            return;
        }

        this.stalkerStore.setSelectedCategory('*');
    }

    clearSelectedItem(): void {
        this.stalkerStore.clearSelectedItem();
    }

    setSearchQuery(query: string): void {
        this.stalkerStore.setSearchPhrase(query);
    }

    loadMore(): void {
        this.hideWatched.loadMore();
    }

    retryAppend(): void {
        void this.stalkerStore.retryContentPage();
    }

    saveScrollPosition(scrollTop: number): void {
        const key = this.scrollIdentity();
        // Re-insert so Map order stays oldest-first for the bound below.
        this.savedScrollPositions.delete(key);
        this.savedScrollPositions.set(key, scrollTop);
        if (this.savedScrollPositions.size > 8) {
            const oldestKey = this.savedScrollPositions.keys().next().value;
            if (oldestKey !== undefined) {
                this.savedScrollPositions.delete(oldestKey);
            }
        }
    }

    consumeSavedScrollPosition(): number | null {
        const key = this.scrollIdentity();
        const saved = this.savedScrollPositions.get(key);
        if (saved === undefined) {
            return null;
        }

        this.savedScrollPositions.delete(key);
        return saved;
    }

    saveCatalogSimilarReturn(navigationId: number): boolean {
        const key = this.scrollIdentity();
        const scrollTop = this.savedScrollPositions.get(key);
        this.similarReturnScroll =
            scrollTop === undefined ? null : { navigationId, key, scrollTop };
        const pagesSaved =
            this.stalkerStore.saveCatalogSimilarReturn(navigationId);
        return pagesSaved || this.similarReturnScroll !== null;
    }

    restoreCatalogSimilarReturn(navigationId: number): void {
        this.stalkerStore.restoreCatalogSimilarReturn(navigationId);
        const saved = this.similarReturnScroll;
        if (saved?.navigationId !== navigationId) return;
        this.similarReturnScroll = null;
        // Closing the destination may briefly show the same list and consume
        // its offset. Re-arm it for when the original detail closes.
        if (saved.key === this.scrollIdentity()) {
            this.saveScrollPosition(saved.scrollTop);
        }
    }

    setContentSortMode(mode: PortalCatalogSortMode): void {
        if (!isStalkerCatalogSortMode(mode)) {
            return;
        }

        this.stalkerStore.setContentSortMode(mode);
        localStorage.setItem(SORT_STORAGE_KEY, mode);
    }

    setGenreFilter(genre: CatalogGenreKey | null): void {
        this.stalkerStore.setGenreFilter(genre);
    }

    private scrollIdentity(): string {
        return [
            // The playlist belongs to the identity: the route provider (and
            // this map with it) survives a same-config portal switch, and a
            // portal A offset must never restore onto portal B's catalog.
            this.stalkerStore.currentPlaylist()?._id ?? '',
            this.stalkerStore.selectedContentType(),
            String(this.stalkerStore.selectedCategoryId() ?? ''),
            this.stalkerStore.searchPhrase(),
            this.stalkerStore.contentSortMode(),
            this.stalkerStore.activeGenre(),
            this.hideWatched.enabled(),
        ].join('|');
    }

    selectItem(item: StalkerVodSource): string[] | null {
        const needsSeriesFetch =
            this.contentType() === 'vod' &&
            (isStalkerSeriesFlag(item.is_series) ||
                isStalkerInlineSeriesFlag(item.series));

        this.stalkerStore.setSelectedItem(
            buildStalkerSelectedVodItem(
                // Rows of the local copy keep the portal's relative artwork.
                processItemUrls(
                    item,
                    this.stalkerStore.currentPlaylist()?.portalUrl ?? ''
                ),
                needsSeriesFetch
            )
        );
        return null;
    }

    refreshSnapshotSelection(): void {
        void this.stalkerStore.refreshEmbeddedSeriesSelection();
    }

    getItemProgress(item: StalkerVodSource): PortalCatalogItemProgress {
        return this.positions.getItemProgress(item);
    }

    /** Shares accepted inline-player ticks with the retained catalog snapshot. */
    applyPlaybackPosition(position: PlaybackPositionData): void {
        this.positions.applyPosition(position);
    }

    async createLinkToPlayVod(
        cmd?: string,
        title?: string,
        thumbnail?: string
    ): Promise<void> {
        await this.stalkerStore.createLinkToPlayVod(cmd, title, thumbnail);
    }

    addToFavorites(item: Record<string, unknown>, onDone?: () => void): void {
        this.stalkerStore.addToFavorites(item, onDone);
    }

    removeFromFavorites(
        favoriteId: string,
        onDone?: () => void,
        context?: import('@iptvnator/shared/interfaces').StalkerPortalItem
    ): void {
        this.stalkerStore.removeFromFavorites(favoriteId, onDone, context);
    }

    fetchMovieFileId(itemId: string): Promise<string | null> {
        return this.stalkerStore.fetchMovieFileId(itemId);
    }

    async fetchLinkToPlay(
        portalUrl: string,
        macAddress: string,
        cmd: string,
        series?: number,
        linkFlags?: StalkerLinkFlagSource | null
    ): Promise<string> {
        return this.stalkerStore.fetchLinkToPlay(
            portalUrl,
            macAddress,
            cmd,
            series,
            linkFlags
        );
    }

    resolveVodPlayback(
        cmd?: string,
        title?: string,
        thumbnail?: string,
        startTime?: number
    ) {
        return this.stalkerStore.resolveVodPlayback(
            cmd,
            title,
            thumbnail,
            undefined,
            undefined,
            startTime
        );
    }

    /**
     * Re-read persisted positions after a renderer-initiated mutation (the
     * season watched batch or a single toggle): the once-per-playlist load
     * cannot see them and the runtime bridge only pushes external-player
     * updates, so grid progress badges would stay stale on return.
     */
    async refreshPositions(playlistId: string): Promise<void> {
        if (this.playlist()?.id !== playlistId) {
            return;
        }
        await this.positions.refresh(playlistId);
    }
}

export function provideStalkerCatalogFacade(): Provider[] {
    return [
        StalkerCatalogFacadeService,
        {
            provide: PORTAL_CATALOG_FACADE,
            useExisting: StalkerCatalogFacadeService,
        },
    ];
}
