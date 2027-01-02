import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    linkedSignal,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { NotificationService } from '@iptvnator/services/notifications';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    StalkerPortalRepairService,
    type StalkerSearchContentType,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import {
    ALL_CATEGORIES_WITHHELD,
    GLOBAL_SEARCH_MIN_LENGTH,
    PlaybackPositionData,
    ResolvedPortalPlayback,
    VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import { ContentCardComponent } from '@iptvnator/portal/shared/ui';
import { SearchLayoutComponent } from '@iptvnator/portal/shared/ui';
import { StalkerInlineDetailComponent } from '../stalker-inline-detail/stalker-inline-detail.component';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    clearNavigationStateKeys,
    getStalkerSimilarOrigin,
    queryParamSignal,
    STALKER_SIMILAR_ORIGIN,
    workspacePortalCommands,
} from '@iptvnator/portal/shared/util';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    StalkerSelectedVodItem,
    StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import {
    buildStalkerSelectedVodItem,
    clearStalkerDetailViewState,
    createStalkerInlineDetailState,
    createPortalFavoritesResource,
    createRefreshTrigger,
    createStalkerDetailViewState,
    isSelectedStalkerVodFavorite,
    isStalkerInlineSeriesFlag,
    isStalkerSeriesFlag,
    normalizeStalkerEntityId,
    toggleStalkerVodFavorite,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerVodPlaybackController } from '../stalker-vod-playback-controller';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { createStalkerVodDetailActions } from '../stalker-vod-detail-actions';
import { StalkerSearchPagingController } from './stalker-search-paging.controller';
import { StalkerWorkspaceRouteSession } from '../stalker-workspace-route-session.service';
import {
    STALKER_VOD_SOURCES_PROVIDERS,
    StalkerVodSources,
} from '../stalker-vod-sources/stalker-vod-sources.service';

interface StalkerFilter {
    key: StalkerSearchContentType;
    label: string;
    translationKey: string;
}

@Component({
    selector: 'app-stalker-search',
    imports: [
        ContentCardComponent,
        FormsModule,
        MatButtonModule,
        MatCheckboxModule,
        SearchLayoutComponent,
        StalkerInlineDetailComponent,
        TranslatePipe,
    ],
    templateUrl: './stalker-search.component.html',
    styleUrl: './stalker-search.component.scss',
    providers: STALKER_VOD_SOURCES_PROVIDERS,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StalkerSearchComponent {
    private readonly activatedRoute = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly routeSession = inject(StalkerWorkspaceRouteSession, {
        optional: true,
    });
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly dataService = inject(DataService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly playlistService = inject(PlaylistsService);
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly stalkerSession = inject(StalkerSessionService);
    private readonly portalRepair = inject(StalkerPortalRepairService);
    private readonly notifications = inject(NotificationService);
    private readonly translateService = inject(TranslateService);
    private readonly logger = createLogger('StalkerSearch');
    private readonly searchLayout = viewChild(SearchLayoutComponent);
    /**
     * The results offset captured when an inline detail opens: the layout
     * destroys the results container while the detail is shown and recreates
     * it at zero, so closing the detail must restore the spot explicitly.
     */
    private savedResultsScrollTop = 0;
    readonly similarSearchReturn = () => {
        const pagingId = this.router.lastSuccessfulNavigation?.()?.id;
        if (pagingId !== undefined) this.paging.saveForSimilarReturn(pagingId);
        return { scrollTop: this.savedResultsScrollTop, pagingId };
    };
    private currentPlaybackOwnerKey = '';

    readonly filterConfig: StalkerFilter[] = [
        {
            key: 'vod',
            label: 'Movies',
            translationKey: 'PORTALS.SIDEBAR.MOVIES',
        },
        {
            key: 'series',
            label: 'Series',
            translationKey: 'PORTALS.SIDEBAR.SERIES',
        },
    ];

    readonly searchTerm = signal('');
    readonly minSearchLength = GLOBAL_SEARCH_MIN_LENGTH;
    readonly routeSearchTerm = queryParamSignal(
        this.activatedRoute,
        'q',
        (value) => (value ?? '').trim()
    );

    private readonly currentPlaylist = computed(() => {
        const playlist = this.playlistContext.activePlaylist();
        return playlist?.macAddress ? playlist : null;
    });
    private readonly currentPlaylistId = computed(
        () => this.currentPlaylist()?._id
    );

    private readonly routeSearchKind = queryParamSignal(
        this.activatedRoute,
        'kind',
        (kind) => (kind === 'vod' || kind === 'series' ? kind : null)
    );
    readonly selectedFilterType = linkedSignal<
        readonly [string | undefined, StalkerSearchContentType | null],
        StalkerSearchContentType
    >({
        source: () => [this.currentPlaylistId(), this.routeSearchKind()],
        computation: ([, kind], previous) => kind ?? previous?.value ?? 'vod',
    });
    readonly filters = computed(() => ({
        series: this.selectedFilterType() === 'series',
        vod: this.selectedFilterType() === 'vod',
    }));
    private readonly favoritesRefresh = createRefreshTrigger();

    readonly itemDetails = signal<StalkerSelectedVodItem | null>(null);
    readonly vodDetailsItem = signal<VodDetailsItem | null>(null);
    readonly inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    readonly playbackSessionKey = computed(() => {
        const sourceId = this.currentPlaylist()?._id;
        const contentId = normalizeStalkerEntityId(this.itemDetails()?.id);
        return sourceId && contentId
            ? createPlaybackSessionKey({ kind: 'vod', sourceId, contentId })
            : '';
    });
    private readonly playbackOwnerKey = computed(() =>
        JSON.stringify([this.playbackSessionKey(), this.selectedFilterType()])
    );
    readonly selectedVodPosition = signal<PlaybackPositionData | null>(null);
    readonly selectedVodPlaybackDuration = computed<number | null>(
        () => this.selectedVodPosition()?.durationSeconds ?? null
    );
    readonly sourceLabel = computed(
        () => this.stalkerStore.currentPlaylist()?.title ?? null
    );
    readonly selectedVodPlaybackPosition = computed<number | null>(
        () => this.selectedVodPosition()?.positionSeconds ?? null
    );
    /** A Play/Resume or menu launch still resolving its stream. */
    readonly playbackStartPending = computed(() =>
        this.vodPlayback.playbackStartPending()
    );
    private readonly vodSources = inject(StalkerVodSources);
    private readonly vodPlayback = new StalkerVodPlaybackController({
        inlinePlayback: this.inlinePlayback,
        selectedVodPosition: this.selectedVodPosition,
        playbackPositions: this.playbackPositions,
        portalPlayer: this.portalPlayer,
        notifications: this.notifications,
        translateService: this.translateService,
        logger: this.logger,
        playbackErrorLogMessage: 'Failed to start search VOD playback',
        playbackOwnerKey: () => this.playbackOwnerKey(),
        tracksPosition: (position) => this.vodSources.track(position),
    });

    readonly portalFavorites = createPortalFavoritesResource(
        this.playlistService,
        () => this.currentPlaylist()?._id,
        () => this.favoritesRefresh.refreshVersion()
    );

    /** Result paging: the portal page, the accumulated list and its flags. */
    readonly paging = new StalkerSearchPagingController({
        searchTerm: this.searchTerm,
        selectedFilterType: this.selectedFilterType,
        currentPlaylist: this.currentPlaylist,
        dataService: this.dataService,
        parentalLock: this.parentalLock,
        stalkerSession: this.stalkerSession,
        portalRepair: this.portalRepair,
        localCatalog: inject(SettingsStore).stalkerCatalogLab,
        logger: this.logger,
        closeWithheldDetail: (withheldCategoryIds) =>
            this.closeWithheldDetail(withheldCategoryIds),
    });
    readonly searchResults = this.paging.searchResults;
    readonly searchHasMore = this.paging.searchHasMore;
    readonly searchAppendError = this.paging.searchAppendError;
    readonly searchScrollResetKey = this.paging.searchScrollResetKey;
    readonly isInitialSearchLoading = this.paging.isInitialSearchLoading;
    readonly isAppendingSearchResults = this.paging.isAppendingSearchResults;

    loadMoreSearchResults(): void {
        this.paging.loadMoreSearchResults();
    }

    readonly isSelectedVodFavorite = signal<boolean>(false);

    constructor() {
        this.vodSources.bind({
            item: this.vodDetailsItem,
            playlist: () => {
                const playlist = this.currentPlaylist();
                return playlist && { id: playlist._id, name: playlist.title };
            },
            ...this.vodPlayback.sourcesHost(),
        });
        const switched = () => {
            this.vodPlayback.retirePendingStart(this.currentPlaybackOwnerKey);
            this.closeInlinePlayer();
            this.vodPlayback.discardPendingPositionLoad();
            this.selectedVodPosition.set(null);
            this.isSelectedVodFavorite.set(false);
            const item = this.vodDetailsItem();
            if (item?.type === 'stalker')
                void this.loadSelectedVodPosition(
                    this.currentPlaylist()?._id ?? '',
                    Number(item.data.id)
                ).catch(() => undefined);
        };
        window.addEventListener('iptvnator-profile-switched', switched);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener('iptvnator-profile-switched', switched)
        );
        this.currentPlaybackOwnerKey = this.playbackOwnerKey();
        effect(() => {
            const ownerKey = this.playbackOwnerKey();
            untracked(() => this.syncPlaybackOwner(ownerKey));
        });

        effect(() => {
            const routeTerm = this.routeSearchTerm();
            if (routeTerm !== this.searchTerm()) {
                this.searchTerm.set(routeTerm);
            }
        });

        effect(() => {
            if (this.routeSession?.isReady() === false) return;
            const playlistId = this.currentPlaylist()?._id;
            if (
                !playlistId ||
                this.router.lastSuccessfulNavigation?.()?.trigger !== 'popstate'
            )
                return;
            untracked(() => {
                const origin = getStalkerSimilarOrigin(window.history.state);
                if (!origin?.search || origin.playlistId !== playlistId) return;
                clearNavigationStateKeys([STALKER_SIMILAR_ORIGIN]);
                this.updateFilter(origin.catalog, true);
                if (origin.search.pagingId !== undefined) {
                    this.paging.restoreAfterSimilarReturn(
                        origin.search.pagingId
                    );
                }
                const item = origin.item as StalkerVodSource;
                if (
                    this.currentPlaylist()?.hiddenStalkerCategories?.[
                        origin.catalog
                    ]?.includes(String(item.category_id)) ||
                    this.parentalLock.isStalkerCategoryLocked(
                        playlistId,
                        origin.catalog,
                        item.category_id
                    )
                )
                    return;
                this.selectItem(item);
                this.savedResultsScrollTop = origin.search.scrollTop;
            });
        });

        effect(() => {
            // Re-evaluate favorite state whenever favorites resource changes.
            this.portalFavorites.value();
            this.syncSelectedVodFavorite();
        });

        // TMDB enrichment patches the STORE's selected item asynchronously;
        // pull the enriched copy back into the local detail snapshots.
        effect(() => {
            const selected = this.stalkerStore.selectedItem();
            const current = this.itemDetails();
            if (!selected || !current || selected === current) {
                return;
            }
            const selectedId = normalizeStalkerEntityId(
                selected.id ?? selected.stream_id
            );
            if (
                !selectedId ||
                selectedId !== normalizeStalkerEntityId(current.id)
            ) {
                return;
            }

            const enriched = selected as StalkerSelectedVodItem;
            this.itemDetails.set(enriched);
            if (this.vodDetailsItem()) {
                this.vodDetailsItem.set(
                    createStalkerDetailViewState(
                        enriched,
                        this.currentPlaylist()?._id ?? ''
                    ).vodDetailsItem
                );
            }
        });
    }

    /** Check if showing item details */
    get showingDetails(): boolean {
        return this.inlineDetail().categoryId !== null;
    }

    /** Get results count for layout */
    get resultsCount(): number {
        return this.searchResults().length;
    }

    updateFilter(key: StalkerSearchContentType, value: boolean) {
        if (value) {
            this.selectedFilterType.set(key);
        }
    }

    selectItem(item: StalkerVodSource) {
        this.savedResultsScrollTop =
            this.searchLayout()?.getResultsScrollTop() ?? 0;
        const filterType = this.selectedFilterType();
        const hasEmbeddedSeries =
            Array.isArray(item.series) && item.series.length > 0;
        const needsSeriesFetch =
            filterType === 'vod' &&
            !hasEmbeddedSeries &&
            (isStalkerSeriesFlag(item.is_series) ||
                isStalkerInlineSeriesFlag(item.series));

        // The setSelectedItem hook gates TMDB enrichment on the CURRENT
        // content type — it must be up to date before the item is set,
        // otherwise the type of the previously open tab leaks in.
        if (filterType === 'vod' || filterType === 'series') {
            this.stalkerStore.setSelectedContentType(filterType);
        }

        this.itemDetails.set(
            buildStalkerSelectedVodItem(item, needsSeriesFetch)
        );

        this.stalkerStore.setSelectedItem(this.itemDetails());

        switch (filterType) {
            case 'vod':
                if (!hasEmbeddedSeries && !needsSeriesFetch) {
                    const detailViewState = createStalkerDetailViewState(
                        this.itemDetails()!,
                        this.currentPlaylist()?._id ?? ''
                    );
                    this.itemDetails.set(detailViewState.itemDetails);
                    this.vodDetailsItem.set(detailViewState.vodDetailsItem);
                    this.syncSelectedVodFavorite();
                    void this.loadSelectedVodPosition(
                        this.currentPlaylist()?._id ?? '',
                        Number(detailViewState.itemDetails?.id)
                    );
                } else {
                    const cleared = clearStalkerDetailViewState();
                    this.vodDetailsItem.set(cleared.vodDetailsItem);
                    this.isSelectedVodFavorite.set(false);
                    this.selectedVodPosition.set(null);
                }
                break;
            default:
                break;
        }
        this.syncPlaybackOwner(this.playbackOwnerKey());
    }

    onVodPlay(item: VodDetailsItem): void {
        if (item.type === 'stalker') {
            void this.startStalkerVodPlayback(
                item.cmd,
                item.data.info?.name,
                item.data.info?.movie_image
            );
        }
    }

    onVodResume(event: {
        item: VodDetailsItem;
        positionSeconds: number;
    }): void {
        if (event.item.type === 'stalker') {
            void this.startStalkerVodPlayback(
                event.item.cmd,
                event.item.data.info?.name,
                event.item.data.info?.movie_image,
                event.positionSeconds
            );
        }
    }

    onVodFavoriteToggled(event: {
        item: VodDetailsItem;
        isFavorite: boolean;
    }): void {
        toggleStalkerVodFavorite(event, {
            addToFavorites: (item, onDone) => this.addToFavorites(item, onDone),
            removeFromFavorites: (favoriteId, onDone, context) =>
                this.removeFromFavorites(favoriteId, onDone, context),
            onComplete: () => {
                this.favoritesRefresh.refresh();
                this.syncSelectedVodFavorite();
            },
        });
    }

    /**
     * Closes the open detail when its genre is withheld by the parental
     * lock (Lock now, idle relock): the title, its playback actions and the
     * store's selected item must not outlive the list row.
     */
    closeWithheldDetail(withheldCategoryIds: ReadonlySet<string>): void {
        const details = this.itemDetails();
        if (!details) {
            return;
        }
        // A detail without a genre is withheld only in fail-closed mode
        // (`ALL_CATEGORIES_WITHHELD`): "unknown genre" is not "no locked
        // genre" while the locks themselves are unknown.
        const categoryId = details.category_id;
        const withheld =
            categoryId === undefined || categoryId === null || categoryId === ''
                ? withheldCategoryIds === ALL_CATEGORIES_WITHHELD
                : withheldCategoryIds.has(String(categoryId));
        if (!withheld) {
            return;
        }
        const cleared = clearStalkerDetailViewState();
        this.itemDetails.set(cleared.itemDetails);
        this.vodDetailsItem.set(cleared.vodDetailsItem);
        this.isSelectedVodFavorite.set(false);
        this.selectedVodPosition.set(null);
        this.closeInlinePlayer();
        this.stalkerStore.setSelectedItem(null);
    }

    /**
     * Leave the search page (e.g. back to the actor page that opened it); the
     * portal's default section when the page opened the session.
     */
    goBack(): void {
        this.backNavigation.back(() =>
            workspacePortalCommands(this.activatedRoute, 'stalker')
        );
    }

    onVodBack(): void {
        const cleared = clearStalkerDetailViewState();
        this.itemDetails.set(cleared.itemDetails);
        this.vodDetailsItem.set(cleared.vodDetailsItem);
        this.isSelectedVodFavorite.set(false);
        this.selectedVodPosition.set(null);
        this.closeInlinePlayer();

        const scrollTop = this.savedResultsScrollTop;
        this.savedResultsScrollTop = 0;
        if (scrollTop > 0) {
            // Two frames: one for change detection to recreate the results
            // container, one to apply the offset to it.
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.searchLayout()?.restoreResultsScrollTop(scrollTop);
                });
            });
        }
    }

    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): void {
        this.vodPlayback.handleInlineTimeUpdate(event);
    }

    closeInlinePlayer(): void {
        this.vodPlayback.closeInlinePlayer();
    }

    showCopyNotification(): void {
        this.vodPlayback.showCopyNotification();
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        this.vodPlayback.handleExternalFallbackRequest(request);
    }

    removeFromFavorites(
        favoriteId: string,
        onDone?: () => void,
        context?: import('@iptvnator/shared/interfaces').StalkerPortalItem
    ) {
        this.stalkerStore.removeFromFavorites(favoriteId, onDone, context);
    }

    addToFavorites(item: Record<string, unknown>, onDone?: () => void) {
        this.stalkerStore.addToFavorites(item, onDone);
    }

    private syncSelectedVodFavorite(): void {
        const item = this.vodDetailsItem();
        this.isSelectedVodFavorite.set(
            isSelectedStalkerVodFavorite(
                item,
                this.portalFavorites.value() ?? []
            )
        );
    }

    private syncPlaybackOwner(ownerKey: string): void {
        if (ownerKey === this.currentPlaybackOwnerKey) return;
        // A start the left movie still resolves no longer applies; a return
        // to it must not find Play held by a hung request.
        this.vodPlayback.retirePendingStart(this.currentPlaybackOwnerKey);
        this.currentPlaybackOwnerKey = ownerKey;
        this.closeInlinePlayer();
    }

    inlineDetail() {
        return createStalkerInlineDetailState(
            this.itemDetails(),
            this.vodDetailsItem(),
            this.selectedFilterType() === 'series' ? 'series' : 'vod'
        );
    }

    readonly vodDetailActions = createStalkerVodDetailActions({
        resolvePlayback: (cmd, title, thumbnail, startTime) =>
            this.stalkerStore.resolveVodPlayback(
                cmd,
                title,
                thumbnail,
                undefined,
                undefined,
                startTime
            ),
        portalPlayer: this.portalPlayer,
        externalPlayback: this.externalPlayback,
        playbackPositions: this.playbackPositions,
        playlistId: () => this.stalkerStore.currentPlaylist()?._id,
        selectedVodId: () => {
            const item = this.vodDetailsItem();
            return item?.type === 'stalker'
                ? Number(item.data.id) || null
                : null;
        },
        selectedVodPosition: this.selectedVodPosition,
        discardPendingPositionLoad: () =>
            this.vodPlayback.discardPendingPositionLoad(),
        beginPendingStart: () => this.vodPlayback.beginPendingStart(),
        notifications: this.notifications,
        translate: this.translateService,
        logError: () => undefined,
    });

    private async startStalkerVodPlayback(
        cmd?: string,
        title?: string,
        thumbnail?: string,
        startTime?: number
    ): Promise<void> {
        await this.vodPlayback.startVodPlayback(() =>
            startTime === undefined
                ? this.stalkerStore.resolveVodPlayback(cmd, title, thumbnail)
                : this.stalkerStore.resolveVodPlayback(
                      cmd,
                      title,
                      thumbnail,
                      undefined,
                      undefined,
                      startTime
                  )
        );
    }

    private async loadSelectedVodPosition(
        playlistId: string,
        vodId: number
    ): Promise<void> {
        await this.vodPlayback.loadSelectedVodPosition(playlistId, vodId);
    }
}
