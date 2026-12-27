import { Provider, Injectable, computed, effect, inject } from '@angular/core';
import {
    CatalogGenreKey,
    PortalCatalogFacade,
    PortalCatalogItemProgress,
    PortalCatalogPlaylistMeta,
    PortalCatalogSortMode,
    PortalWatchStateFilter,
    PORTAL_CATALOG_FACADE,
    resolvePortalSeriesWatchState,
    watchStateFromProgressPercent,
} from '@iptvnator/portal/shared/util';
import { VodSourceDiscoveryService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    CATALOG_INITIAL_WINDOW,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access/store';
import {
    catalogVersionFormats,
    withoutTrailingFormat,
} from './catalog-version-formats.util';
import { createXtreamCatalogLabels } from './xtream-catalog-labels';
import { createCatalogGenreDiagnostics } from './xtream-catalog-genre-diagnostics';
import { XtreamCatalogSortOverride } from './xtream-catalog-sort-override';

const SORT_STORAGE_KEY = 'xtream-category-sort-mode';

const isValidSortMode = (mode: string | null): mode is PortalCatalogSortMode =>
    mode === 'date-desc' ||
    mode === 'date-asc' ||
    mode === 'name-asc' ||
    mode === 'name-desc' ||
    mode === 'rating-desc' ||
    mode === 'rating-asc' ||
    mode === 'provider';

const isRatingSortMode = (mode: PortalCatalogSortMode): boolean =>
    mode === 'rating-desc' || mode === 'rating-asc';

@Injectable()
export class XtreamCatalogFacadeService implements PortalCatalogFacade<
    Record<string, unknown>,
    Record<string, unknown>,
    unknown
> {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly sortOverride = inject(XtreamCatalogSortOverride);
    private readonly settings = inject(SettingsStore);
    private readonly logger = createLogger('XtreamCatalogFacade');

    /**
     * Only where the movie page can offer the other versions; elsewhere a
     * grouped card would put them out of reach.
     */
    private readonly canPickVersion = inject(VodSourceDiscoveryService)
        .isAvailable;

    readonly provider = 'xtream' as const;
    readonly contentType = this.xtreamStore.selectedContentType;
    readonly selectedCategory = this.xtreamStore.getSelectedCategory;
    /**
     * The first page of the selected list, read ahead of it and shown until
     * the list is here; null in every other state (see `withCatalogHead`).
     */
    private readonly head = this.xtreamStore.catalogHeadItems;
    private readonly headCards = computed(() => {
        const head = this.head();
        return head && this.xtreamStore.groupedCatalogCards()(head);
    });
    readonly paginatedContent = computed(
        () => this.headCards()?.cards ?? this.xtreamStore.getPaginatedContent()
    );
    readonly selectedItem = this.xtreamStore.selectedItem;
    /** A full first page says nothing about the rows behind it: assume more. */
    readonly hasMore = computed(() => {
        const head = this.head();
        return head
            ? head.length >= CATALOG_INITIAL_WINDOW
            : this.xtreamStore.hasMoreContent();
    });
    /**
     * Appends are synchronous in-memory slices, never pending and never
     * failing. Only the list behind a first page is still on its way.
     */
    readonly isAppending = computed(
        () => this.head() !== null && this.hasMore()
    );
    readonly appendError = computed(() => false);
    readonly isPaginatedContentLoading = computed(
        () =>
            this.head() === null && this.xtreamStore.isPaginatedContentLoading()
    );
    /** The count belongs to the list; a first page does not know it. */
    readonly isItemCountPending = computed(() => this.head() !== null);
    readonly selectedCategoryTitle = computed(() => {
        if (!this.xtreamStore.selectedCategoryId()) {
            return null;
        }
        const category = this.selectedCategory();
        return String(
            category?.['name'] ??
                category?.['title'] ??
                category?.['category_name'] ??
                ''
        );
    });
    readonly categoryItemCount = computed(
        () =>
            this.head()?.length ??
            this.xtreamStore.selectItemsFromSelectedCategory().length
    );
    readonly contentSortMode = computed<PortalCatalogSortMode>(() => {
        const mode = this.xtreamStore.contentSortMode();

        return this.supportsSortMode(mode) ? mode : 'date-desc';
    });
    get supportsRatingSort(): boolean {
        const type = this.contentType();
        return type === 'vod' || type === 'series';
    }
    get supportsProviderOrder(): boolean {
        const type = this.contentType();
        return type === 'vod' || type === 'series';
    }
    get supportsWatchStateFilter(): boolean {
        return this.contentType() === 'vod';
    }
    readonly watchStateFilter = computed<PortalWatchStateFilter>(() =>
        this.supportsWatchStateFilter
            ? this.xtreamStore.watchStateFilter()
            : null
    );
    readonly watchFilterLoadState = computed(() => {
        if (
            !this.supportsWatchStateFilter ||
            !this.xtreamStore.currentPlaylist()?.id ||
            this.xtreamStore.positionsPlaylistId() !==
                this.xtreamStore.currentPlaylist()?.id
        )
            return 'idle';
        return this.xtreamStore.positionsLoadState();
    });

    private readonly vodCategoryNames = computed(() => {
        const categories: Record<string, unknown>[] = this.xtreamStore
            .vodCategories()
            .map((category) => ({ ...category }));
        return new Map(
            categories.map((category) => [
                Number(category['category_id'] ?? category['id']),
                String(category['name'] ?? category['category_name'] ?? ''),
            ])
        );
    });

    readonly minRating = computed(() =>
        this.supportsRatingSort ? this.xtreamStore.minRating() : null
    );
    readonly genreFacets = this.xtreamStore.genreFacets;
    readonly genreFilter = this.xtreamStore.activeGenre;
    private readonly genreDiagnostics = createCatalogGenreDiagnostics(
        this.xtreamStore,
        this.logger
    );
    readonly labels = createXtreamCatalogLabels(
        this.xtreamStore,
        this.settings
    );
    readonly playlist = computed<PortalCatalogPlaylistMeta | null>(() => {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) {
            return null;
        }

        return {
            id: String(playlist.id),
            title: playlist.name ?? playlist.title ?? 'Xtream',
        };
    });

    constructor() {
        effect(() =>
            this.xtreamStore.setGroupVersions(
                this.canPickVersion &&
                    this.settings.groupMovieVersions?.() === true
            )
        );
        effect(() =>
            this.xtreamStore.setCatalogLabels(
                this.labels.enabled() ? this.labels.ownLanguages() : null
            )
        );
    }

    initialize(categoryId?: string | null): void {
        // A one-off order for this entry wins over the saved one, unsaved.
        const requested = this.sortOverride.consume();
        const savedSortMode = localStorage.getItem(SORT_STORAGE_KEY);
        if (requested && this.supportsSortMode(requested)) {
            this.xtreamStore.setContentSortMode(requested);
        } else if (isValidSortMode(savedSortMode)) {
            this.setContentSortMode(savedSortMode);
        }

        // Every genuine catalog entry (including Back from inline playback)
        // refreshes persisted progress. Filtering and append remain memory-only.
        this.refreshPositions();

        this.clearSelectedItem();

        if (categoryId) {
            this.xtreamStore.setSelectedCategory(Number(categoryId));
        } else {
            this.xtreamStore.setSelectedCategory(null);
        }
    }

    clearSelectedItem(): void {
        this.xtreamStore.setSelectedItem(null);
    }

    setSearchQuery(query: string): void {
        this.xtreamStore.setCategorySearchTerm(query);
    }

    loadMore(): void {
        this.xtreamStore.loadMoreContent();
    }

    retryAppend(): void {
        // In-memory appends cannot fail; nothing to retry.
    }

    saveScrollPosition(scrollTop: number): void {
        this.xtreamStore.saveCatalogScrollState(scrollTop);
    }

    consumeSavedScrollPosition(): number | null {
        return this.xtreamStore.consumeCatalogScrollState();
    }

    private supportsSortMode(mode: PortalCatalogSortMode): boolean {
        if (mode === 'provider') return this.supportsProviderOrder;
        return !isRatingSortMode(mode) || this.supportsRatingSort;
    }

    setContentSortMode(mode: PortalCatalogSortMode): void {
        if (!this.supportsSortMode(mode)) {
            return;
        }

        this.xtreamStore.setContentSortMode(mode);
        localStorage.setItem(SORT_STORAGE_KEY, mode);
    }

    setMinRating(value: number | null): void {
        if (!this.supportsRatingSort) {
            return;
        }

        this.xtreamStore.setMinRating(value);
    }

    setGenreFilter(genre: CatalogGenreKey | null): void {
        if (this.supportsRatingSort) this.xtreamStore.setGenreFilter(genre);
    }

    setWatchStateFilter(value: PortalWatchStateFilter): void {
        if (this.supportsWatchStateFilter)
            this.xtreamStore.setWatchStateFilter(value);
    }

    retryWatchFilterPositions(): void {
        if (this.supportsWatchStateFilter) this.refreshPositions();
    }

    private refreshPositions(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) return;
        void this.xtreamStore.loadAllPositions(playlistId).catch((error) => {
            this.logger.warn(
                'Failed to load catalog playback positions',
                error
            );
        });
    }

    selectItem(item: Record<string, unknown>): string[] | null {
        const shownId = item['xtream_id'];
        if (shownId === undefined || shownId === null) {
            return null;
        }
        // A grouped card opens the version that was watched, when there is one.
        const watched = this.furthestVersion(Number(shownId));
        const target = watched && watched.progress > 0 ? watched.item : item;
        const xtreamId = target['xtream_id'] ?? shownId;

        const selectedCategoryId = this.xtreamStore.selectedCategoryId();
        if (selectedCategoryId !== null && selectedCategoryId !== undefined) {
            return [String(xtreamId)];
        }

        const categoryId = target['category_id'];
        if (categoryId === undefined || categoryId === null) {
            return null;
        }

        return [String(categoryId), String(xtreamId)];
    }

    getItemProgress(item: Record<string, unknown>): PortalCatalogItemProgress {
        const isSeries = this.contentType() === 'series';
        const itemId = Number(
            item['xtream_id'] ?? item['series_id'] ?? item['stream_id']
        );
        if (Number.isNaN(itemId)) {
            return {};
        }

        const labels = this.labels.cardInfo(item, this.headCards()?.versions);
        if (isSeries) {
            return {
                ...labels,
                watchState: resolvePortalSeriesWatchState(
                    this.xtreamStore.hasSeriesProgress(itemId)
                ),
            };
        }

        const versions = this.furthestVersion(itemId);
        const progress =
            versions?.progress ??
            this.xtreamStore.getProgressPercent(itemId, 'vod');
        return {
            progress,
            watchState: watchStateFromProgressPercent(progress),
            ...(versions ? this.versionInfo(versions.all) : {}),
            ...labels,
        };
    }

    /** What a grouped card says about the versions behind it. */
    private versionInfo(versions: readonly Record<string, unknown>[]) {
        const categories = this.vodCategoryNames();
        const titleOf = (item: Record<string, unknown>) =>
            String(item['title'] ?? item['name'] ?? '');
        const versionFormats = catalogVersionFormats(
            versions.map((item) => ({
                title: titleOf(item),
                category: categories.get(Number(item['category_id'])) ?? '',
            }))
        );
        return {
            versionCount: versions.length,
            versionFormats,
            ...(versionFormats.length
                ? { title: withoutTrailingFormat(titleOf(versions[0])) }
                : {}),
        };
    }

    /** Of the versions behind a grouped card, the one watched furthest. */
    private furthestVersion(shownId: number) {
        const versions = (
            this.headCards()?.versions ?? this.xtreamStore.catalogVersions()
        ).get(shownId);
        if (!versions || this.contentType() !== 'vod') return null;
        const watched = versions.map((item) => ({
            item: item as Record<string, unknown>,
            progress: this.xtreamStore.getProgressPercent(
                Number(item.xtream_id ?? item.stream_id),
                'vod'
            ),
        }));
        return {
            all: versions,
            ...watched.reduce((best, next) =>
                next.progress > best.progress ? next : best
            ),
        };
    }
}

export function provideXtreamCatalogFacade(): Provider[] {
    return [
        XtreamCatalogFacadeService,
        {
            provide: PORTAL_CATALOG_FACADE,
            useExisting: XtreamCatalogFacadeService,
        },
    ];
}
