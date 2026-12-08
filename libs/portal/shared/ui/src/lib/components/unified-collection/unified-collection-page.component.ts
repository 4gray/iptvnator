import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    isCatalogUnavailable,
    XTREAM_FAVORITE_IDENTITY_CONFLICT,
} from '@iptvnator/shared/interfaces';
import { NgTemplateOutlet } from '@angular/common';
import {
    AfterContentInit,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    computed,
    contentChild,
    ElementRef,
    HostListener,
    inject,
    input,
    signal,
    TemplateRef,
} from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconButton } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBar } from '@angular/material/progress-bar';
import { NotificationService } from '@iptvnator/services/notifications';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelListSkeletonComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
    PortalDetailShellComponent,
} from '@iptvnator/ui/components';
import {
    clearNavigationStateKeys,
    CollectionScope,
    isTypingInInput,
    LiveLayoutSidebarStateService,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    queryParamSignal,
    routeParamSignal,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    CollectionLoadRequest,
    CollectionMode,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';
import {
    createClearCollectionAction,
    setupClearCollectionViewCommand,
} from './unified-collection-clear-action';
import { injectCollectionContentTypeState } from './unified-collection-content-type';
import {
    buildCollectionDetailNavigation,
    buildCollectionPortalNavigation,
} from './unified-collection-detail-navigation';
import { createCollectionDetailState } from './unified-collection-detail-state';
import { createFavoritesSortState } from './unified-collection-favorites-sort';
import {
    CollectionViewStateHistory,
    currentLiveCollectionItemState,
    pushOpenCollectionDetailState,
    setupCollectionViewStateSync,
} from './unified-collection-history';
import { createCollectionModeLabels } from './unified-collection-labels';
import { setupCollectionLoad } from './unified-collection-load';
import { createCollectionScopeState } from './unified-collection-scope';
import { createCollectionScrollState } from './unified-collection-scroll';
import { collectionSkeletonShowsEpg } from './unified-collection-skeleton';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';
import { createFavoriteFoldersView } from '../favorite-channel-folders/favorite-folders-view';
import { StateViewComponent } from '@iptvnator/ui/state';

@Component({
    selector: 'app-unified-collection-page',
    templateUrl: './unified-collection-page.component.html',
    styleUrl: './unified-collection-page.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [UnifiedCollectionDataService],
    imports: [
        StateViewComponent,
        ChannelListSkeletonComponent,
        NgTemplateOutlet,
        MatButtonToggleModule,
        MatIconButton,
        MatIconModule,
        MatMenuModule,
        MatProgressBar,
        MatTooltip,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        PortalDetailShellComponent,
        TranslatePipe,
        UnifiedGridTabComponent,
        UnifiedLiveTabComponent,
    ],
})
export class UnifiedCollectionPageComponent implements AfterContentInit {
    readonly mode = input<CollectionMode>('favorites');
    readonly enableFavoriteFolders = input(false);
    readonly portalType = input<string>();
    readonly playlistIdInput = input<string | undefined>(undefined, {
        alias: 'playlistId',
    });
    readonly defaultScope = input<CollectionScope>();
    readonly headerContent = input<TemplateRef<unknown> | null>(null);
    readonly alternateContent = input<TemplateRef<unknown> | null>(null);

    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly data = inject(UnifiedCollectionDataService);
    private readonly notifications = inject(NotificationService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly liveSidebarStateService = inject(
        LiveLayoutSidebarStateService
    );
    readonly detailTemplate = contentChild(UnifiedCollectionDetailDirective);
    readonly workspaceSearchTerm = queryParamSignal(this.route, 'q', (value) =>
        (value ?? '').trim()
    );
    private readonly routePlaylistId = routeParamSignal<string | undefined>(
        this.route,
        'id',
        (value) => value ?? undefined
    );
    readonly playlistId = computed(
        () => this.playlistIdInput() ?? this.routePlaylistId()
    );
    private readonly viewStateHistory = new CollectionViewStateHistory();

    readonly isLoading = this.data.isLoading;
    readonly showInitialLoading = computed(
        () => this.isLoading() || this.folderView.isLoading()
    );
    readonly isReloading = this.data.isReloading;
    readonly showReloadIndicator = this.data.showReloadIndicator;
    readonly allItems = this.data.allItems;
    readonly favoriteUidSet = this.data.favoriteUidSet;
    readonly skeletonCards = Array.from({ length: 8 }, (_, i) => i);
    readonly pendingAutoOpenLiveItem = signal(currentLiveCollectionItemState());

    private readonly contentType = injectCollectionContentTypeState(
        this.allItems,
        this.viewStateHistory.current()?.selectedContentType ?? 'live',
        {
            enabled: this.enableFavoriteFolders,
            hasFolders: () => this.folderView.folders().length > 0,
        }
    );
    readonly selectedContentType = this.contentType.selected;
    readonly onContentTypeChange = this.contentType.select;
    readonly liveItems = this.contentType.liveItems;
    readonly movieItems = this.contentType.movieItems;
    readonly seriesItems = this.contentType.seriesItems;
    readonly hasLive = this.contentType.hasLive;
    readonly hasMovies = this.contentType.hasMovies;
    readonly hasSeries = this.contentType.hasSeries;
    readonly showContentToggle = this.contentType.showToggle;
    readonly currentTypeItems = computed(() =>
        this.alternateContent()
            ? EMPTY_ITEMS
            : this.contentType.currentTypeItems()
    );
    readonly currentTypeLabelKey = this.contentType.currentTypeLabelKey;

    private readonly scopeState = createCollectionScopeState({
        scopeKey: this.mode,
        playlistId: this.playlistId,
        defaultScope: this.defaultScope,
        historyScope: computed(() => this.viewStateHistory.current()?.scope),
    });
    readonly scope = this.scopeState.scope;
    readonly onScopeChange = this.scopeState.select;
    readonly showScopeToggle = this.scopeState.showToggle;
    readonly effectiveScope = this.scopeState.effective;
    readonly scopedItems = computed(() => {
        const request = this.data.loadedRequest();
        return request?.scope === this.effectiveScope() &&
            (request.scope === 'all' ||
                (request.playlistId === this.playlistId() &&
                    request.portalType === this.portalType()))
            ? this.allItems()
            : EMPTY_ITEMS;
    });
    private readonly scrollState = createCollectionScrollState(
        this.hostElement
    );
    readonly rememberScroll = this.scrollState.commit;
    /** Skeleton rows reserve the programme line like the rows they stand for. */
    readonly skeletonShowsEpg = computed(() =>
        collectionSkeletonShowsEpg(this.portalType(), this.effectiveScope(), {
            xmltv: this.epgPreferences.enabled() && this.runtime.supportsEpg,
            provider:
                this.epgPreferences.enabled() &&
                this.runtime.supportsProviderEpg,
        })
    );
    private readonly requestedScope = computed<CollectionLoadRequest>(() => ({
        scope: this.effectiveScope(),
        playlistId: this.playlistId(),
        portalType: this.portalType(),
    }));
    /**
     * Scope of the rows on screen. Every action on them (Clear, drag
     * reorder) uses this instead of `effectiveScope()`, which already names
     * the requested scope while a reload is in flight — "This playlist"
     * against global rows would delete other playlists' favorites or write
     * foreign URLs into this playlist.
     */
    private readonly mutationRequest = computed(
        () => this.data.loadedRequest() ?? this.requestedScope()
    );

    private readonly labels = createCollectionModeLabels(this.mode);
    readonly title = this.labels.title;
    readonly clearButtonTooltipKey = this.labels.clearTooltipKey;
    readonly emptyStateIcon = this.labels.emptyStateIcon;
    readonly emptyStateTitleKey = this.labels.emptyStateTitleKey;
    readonly emptyStateBodyKey = this.labels.emptyStateBodyKey;

    private readonly favoritesSort = createFavoritesSortState();
    readonly favSortMode = this.favoritesSort.mode;
    readonly favSortLabelKey = this.favoritesSort.labelKey;
    readonly favSortOptions = this.favoritesSort.options;
    readonly setFavSortMode = this.favoritesSort.setMode;
    readonly showFavSortButton = computed(
        () =>
            this.mode() === 'favorites' &&
            this.selectedContentType() === 'live' &&
            this.hasLive()
    );
    readonly isSidebarCollapsed =
        this.liveSidebarStateService.isCollapsedFor('collection');
    readonly showSidebarToggle = computed(
        () =>
            this.selectedContentType() === 'live' &&
            (this.hasLive() || this.enableFavoriteFolders())
    );

    private readonly loadEffect = setupCollectionLoad({
        mode: this.mode,
        portalType: this.portalType,
        playlistId: this.playlistId,
        scope: this.effectiveScope,
        load: (request) => void this.loadData(request),
    });
    private readonly viewStateSync = setupCollectionViewStateSync({
        history: this.viewStateHistory,
        selectedContentType: this.selectedContentType,
        scope: computed(() =>
            this.showScopeToggle() ? this.scope() : undefined
        ),
    });
    private readonly clearAction = createClearCollectionAction({
        mode: this.mode,
        items: this.currentTypeItems,
        typeLabelKey: this.currentTypeLabelKey,
        isPlaylistScope: () => this.mutationRequest().scope === 'playlist',
        data: this.data,
        dropCurrentType: () => this.dropCurrentContentType(),
        reload: () => this.loadCurrentScope(),
    });
    readonly clearAllCurrent = this.clearAction.run;
    private readonly detailState = createCollectionDetailState({
        items: this.allItems,
        isLoading: this.isLoading,
        mode: this.mode,
        portalType: this.portalType,
        detailTemplate: this.detailTemplate,
        onOpen: (contentType) => this.selectedContentType.set(contentType),
        onClear: () => this.autoSelectContentType(),
    });
    readonly selectedDetailItem = this.detailState.item;
    readonly selectedDetailSeriesResume = this.detailState.seriesResume;
    readonly detailContext = this.detailState.context;
    readonly isDetailPending = this.detailState.isPending;
    readonly folderView = createFavoriteFoldersView({
        enabled: this.enableFavoriteFolders,
        active: computed(
            () =>
                this.selectedContentType() === 'live' &&
                !this.showInitialLoading() &&
                !this.detailContext() &&
                !this.isDetailPending()
        ),
        items: this.liveItems,
        search: this.workspaceSearchTerm,
    });

    constructor() {
        setupClearCollectionViewCommand({
            mode: this.mode,
            selectedContentType: this.selectedContentType,
            currentTypeItems: this.currentTypeItems,
            labelKey: this.clearButtonTooltipKey,
            typeLabelKey: this.currentTypeLabelKey,
            run: () => this.clearAllCurrent(),
        });
    }

    ngAfterContentInit(): void {
        this.restoreFromHistory();
    }

    @HostListener('window:popstate')
    restoreFromHistory(): void {
        this.viewStateSync.restore();
        this.detailState.syncFromHistory();
        this.scrollState.restore();
    }

    @HostListener('window:iptvnator-profile-switched')
    onProfileSwitched(): void {
        this.data.resetForProfile();
        this.folderView.resetForProfile();
        this.detailState.clear();
        this.onLiveAutoOpenHandled();
        // Destroy the previous profile's player even if the new list resolves
        // before Angular's next render and contains the same channel.
        this.changeDetector.detectChanges();
        void this.loadCurrentScope();
    }

    @HostListener('window:iptvnator-history-changed')
    @HostListener('window:iptvnator-favorites-changed')
    onFavoritesChanged(): void {
        void this.loadCurrentScope();
    }

    goToDashboard(): void {
        void this.router.navigate(['/workspace', 'dashboard']);
    }

    toggleSidebar(restoreFocus = false): void {
        this.liveSidebarStateService.toggle('collection');
        if (restoreFocus && this.enableFavoriteFolders()) {
            this.folderView.focusSidebarToggle();
        }
    }

    /**
     * Cmd/Ctrl+B mirrors the routed live layouts (M3U, Xtream, Stalker): the
     * hidden-list state advertises the shortcut, so the collection live tab
     * must honour it too. Only while that tab, and therefore the rail, is on
     * screen; the movies/series grids have nothing to hide.
     */
    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        if (
            !this.alternateContent() &&
            this.showSidebarToggle() &&
            (event.metaKey || event.ctrlKey) &&
            event.key.toLowerCase() === 'b' &&
            !isTypingInInput(event) &&
            // Behind the workspace's phone context drawer the route content
            // is inert; this document-level listener still fires, so it
            // opts out itself instead of toggling an obscured rail.
            !this.hostElement.nativeElement.closest('[inert]')
        ) {
            event.preventDefault();
            this.toggleSidebar();
        }
    }

    onGridItemSelected(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        this.viewStateSync.commitCurrent();
        if (this.headerContent() || this.alternateContent()) {
            this.rememberScroll();
        }

        if (this.detailState.canOpen(item)) {
            pushOpenCollectionDetailState(item);
            this.detailState.open(item);
            return;
        }

        const navigation =
            buildCollectionDetailNavigation(this.mode(), item) ??
            buildCollectionPortalNavigation(item, this.router.url);
        if (!navigation) {
            return;
        }

        void this.router.navigate(navigation.link, {
            state: navigation.state,
        });
    }

    async onRemoveItem(item: UnifiedCollectionItem): Promise<void> {
        try {
            await this.data.removeItem(this.mode(), item);
        } catch {
            this.notifications.error('PORTALS.FAVORITE_SAVE_FAILED');
        }
    }

    async onFavoriteToggled(item: UnifiedCollectionItem): Promise<void> {
        if (this.mode() !== 'recent') return;

        try {
            await this.data.toggleFavorite(item);
        } catch (error) {
            const key =
                error instanceof Error &&
                error.message === XTREAM_FAVORITE_IDENTITY_CONFLICT
                    ? 'PORTALS.FAVORITE_IDENTITY_CONFLICT'
                    : 'PORTALS.FAVORITE_SAVE_FAILED';
            this.notifications.error(key);
        }
    }

    async onReorder(items: UnifiedCollectionItem[]): Promise<void> {
        await this.data.reorder(
            this.folderView.mergeReorderedItems(items),
            this.mutationRequest()
        );
    }

    onItemPlayed(item: UnifiedCollectionItem): void {
        if (this.mode() === 'recent') this.data.promoteRecentItem(item);
    }

    onLiveAutoOpenHandled(): void {
        this.pendingAutoOpenLiveItem.set(null);
        clearNavigationStateKeys([OPEN_LIVE_COLLECTION_ITEM_STATE_KEY]);
    }

    /** Take the just-cleared tab off screen and move to a remaining one. */
    private dropCurrentContentType(): void {
        this.data.dropContentType(this.selectedContentType());
        this.autoSelectContentType();
    }

    private loadCurrentScope(): Promise<void> {
        return this.loadData({ mode: this.mode(), ...this.requestedScope() });
    }

    private async loadData(
        params: CollectionLoadRequest & { mode: CollectionMode }
    ): Promise<void> {
        const stillCurrent = this.data.captureProfile();
        const [items] = await Promise.all([
            this.data.load(params),
            this.folderView.load(),
        ]);
        if (!items || !stillCurrent() || this.allItems() !== items) return;

        this.autoSelectContentType();
        if (
            this.pendingAutoOpenLiveItem() &&
            items.some((item) => item.contentType === 'live')
        ) {
            this.selectedContentType.set('live');
        }
    }

    /** Never moves off the tab an open inline detail belongs to. */
    private autoSelectContentType(): void {
        if (this.selectedDetailItem()) {
            return;
        }

        this.contentType.autoSelect();
    }
}

const EMPTY_ITEMS: UnifiedCollectionItem[] = [];
