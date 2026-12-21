import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import { NgTemplateOutlet } from '@angular/common';
import {
    AfterContentInit,
    ChangeDetectionStrategy,
    Component,
    computed,
    contentChild,
    ElementRef,
    HostListener,
    inject,
    input,
    output,
    signal,
    TemplateRef,
    viewChild,
} from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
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
    CollectionScope,
    clearNavigationStateKeys,
    CollectionContentType,
    LiveLayoutSidebarStateService,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    queryParamSignal,
    UnifiedCollectionItem,
    isLiveSidebarShortcut,
} from '@iptvnator/portal/shared/util';
import {
    CollectionMode,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { favoriteSaveFailureKey } from './unified-collection-favorite-error';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';
import {
    createClearCollectionAction,
    setupClearCollectionViewCommand,
} from './unified-collection-clear-action';
import { createCollectionContentTypeState } from './unified-collection-content-type';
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
import { createCollectionHeaderState } from './unified-collection-header';
import { createCollectionModeLabels } from './unified-collection-labels';
import {
    setupCollectionLoad,
    setupCollectionProfileSwitch,
    createCollectionRequests,
} from './unified-collection-load';
import {
    createCollectionScopeState,
    injectCollectionPlaylistId,
} from './unified-collection-scope';
import { createCollectionScrollState } from './unified-collection-scroll';
import { collectionSkeletonShowsEpg } from './unified-collection-skeleton';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';
import { createFavoriteFoldersView } from '../favorite-channel-folders/favorite-folders-view';
import { StandbyViewComponent, StateViewComponent } from '@iptvnator/ui/state';

@Component({
    selector: 'app-unified-collection-page',
    templateUrl: './unified-collection-page.component.html',
    styleUrl: './unified-collection-page.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [UnifiedCollectionDataService],
    imports: [
        StandbyViewComponent,
        StateViewComponent,
        ChannelListSkeletonComponent,
        NgTemplateOutlet,
        MatButtonToggleModule,
        MatDivider,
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
    /** Where the header switch starts (Settings: switch in the header). */
    readonly defaultScope = input<CollectionScope>();
    readonly showWatchedTab = input(false);
    readonly watchedTabSelected = output<boolean>();
    readonly alternateContent = input<TemplateRef<unknown> | null>(null);

    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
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
    readonly playlistId = injectCollectionPlaylistId(this.playlistIdInput);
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

    private readonly contentType = createCollectionContentTypeState(
        this.allItems,
        this.viewStateHistory.current()?.selectedContentType ?? 'live',
        {
            enabled: this.enableFavoriteFolders,
            hasFolders: () => this.folderView.folders().length > 0,
        }
    );
    readonly selectedContentType = this.contentType.selected;
    onContentTypeChange(type: CollectionContentType | 'watched'): void {
        if (type !== 'watched') this.contentType.select(type);
        this.watchedTabSelected.emit(type === 'watched');
    }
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
        playlistId: this.playlistId,
        defaultScope: this.defaultScope,
        historyScope: computed(() => this.viewStateHistory.current()?.scope),
    });
    readonly scope = this.scopeState.scope;
    readonly onScopeChange = this.scopeState.select;
    readonly showScopeToggle = this.scopeState.showToggle;
    readonly showScopeSwitch = this.scopeState.switchVisible;
    readonly effectiveScope = this.scopeState.effective;
    private readonly requests = createCollectionRequests({
        scope: this.effectiveScope,
        playlistId: this.playlistId,
        portalType: this.portalType,
        loaded: this.data.loadedRequest,
        items: this.allItems,
    });
    readonly scopedItems = this.requests.scopedItems;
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
    private readonly mutationRequest = this.requests.mutation;

    protected readonly labels = createCollectionModeLabels(this.mode);
    readonly title = this.labels.title;
    readonly clearButtonTooltipKey = this.labels.clearTooltipKey;
    readonly emptyStateIcon = this.labels.emptyStateIcon;
    readonly emptyStateTitleKey = this.labels.emptyStateTitleKey;
    readonly emptyStateBodyKey = this.labels.emptyStateBodyKey;
    /**
     * Nothing saved anywhere yet (no items, folders or search, and no
     * narrower scope to widen): the page is one standby screen. The
     * watched list (`alternateContent`) is checked before it.
     */
    readonly nothingSaved = computed(
        () =>
            !this.allItems().length &&
            !this.folderView.folders().length &&
            !this.workspaceSearchTerm() &&
            !(this.showScopeToggle() && this.scope() === 'playlist')
    );

    private readonly favoritesSort = createFavoritesSortState();
    readonly favSortMode = this.favoritesSort.mode;
    readonly favSortLabelKey = this.favoritesSort.labelKey;
    readonly favSortOptions = this.favoritesSort.options;
    readonly setFavSortMode = this.favoritesSort.setMode;
    readonly isSidebarCollapsed =
        this.liveSidebarStateService.isCollapsedFor('collection');
    readonly showSidebarToggle = computed(
        () =>
            !this.alternateContent() &&
            !this.nothingSaved() &&
            this.selectedContentType() === 'live' &&
            (this.hasLive() || this.enableFavoriteFolders())
    );

    private readonly loadCurrentScope = setupCollectionLoad({
        mode: this.mode,
        request: this.requests.requested,
        load: (params, options) => this.data.load(params, options),
        loadFolders: () => this.folderView.load(),
        onLoaded: (items) => {
            this.autoSelectContentType();
            if (
                this.pendingAutoOpenLiveItem() &&
                items.some((item) => item.contentType === 'live')
            ) {
                this.selectedContentType.set('live');
            }
        },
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

    readonly gridTab = viewChild(UnifiedGridTabComponent);
    readonly header = createCollectionHeaderState(this);

    constructor() {
        setupCollectionProfileSwitch({
            resetFolders: () => this.folderView.resetForProfile(),
            resetView: () => {
                this.detailState.clear();
                this.onLiveAutoOpenHandled();
            },
            reload: this.loadCurrentScope,
        });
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

    @HostListener('window:iptvnator-history-changed')
    @HostListener('window:iptvnator-favorites-changed')
    onFavoritesChanged(): void {
        // Sync polls and other windows land here: refresh quietly in place.
        void this.loadCurrentScope({ background: true });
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
            this.showSidebarToggle() &&
            isLiveSidebarShortcut(event, this.hostElement.nativeElement)
        ) {
            event.preventDefault();
            this.toggleSidebar();
        }
    }

    onGridItemSelected(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        this.viewStateSync.commitCurrent();
        if (this.showWatchedTab() || this.alternateContent())
            this.rememberScroll();

        if (this.detailState.canOpen(item)) {
            pushOpenCollectionDetailState(item);
            this.detailState.open(item);
            return;
        }

        const navigation =
            buildCollectionDetailNavigation(this.mode(), item) ??
            buildCollectionPortalNavigation(item, this.router.url);
        if (!navigation) return;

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
            const key = favoriteSaveFailureKey(error);
            if (key) this.notifications.error(key);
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

    /** Never moves off the tab an open inline detail belongs to. */
    private autoSelectContentType(): void {
        if (!this.selectedDetailItem()) this.contentType.autoSelect();
    }
}

const EMPTY_ITEMS: UnifiedCollectionItem[] = [];
