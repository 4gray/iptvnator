import { StandbyPanelComponent } from '@iptvnator/ui/state';
import { personalScopeGeneration } from '@iptvnator/services/profiles';
import { stalkerFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    ChannelContextMenuComponent,
    ChannelScrollFocusDirective,
    type FavoriteFolderMenuAction,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import { NgTemplateOutlet } from '@angular/common';
import {
    DestroyRef,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    HostListener,
    computed,
    effect,
    ElementRef,
    forwardRef,
    inject,
    linkedSignal,
    OnDestroy,
    type Signal,
    signal,
    TemplateRef,
    untracked,
    viewChild,
    viewChildren,
} from '@angular/core';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { NotificationService } from '@iptvnator/services/notifications';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    ChannelListItemComponent,
    ChannelListSkeletonComponent,
    EpgMappingDialogComponent,
    ResizableDirective,
    ChannelDetailsDialogComponent,
    ChannelStreamUrlCopier,
    toPortalChannelDetails,
} from '@iptvnator/ui/components';
import {
    EpgPreferencesService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { RecordingsService } from '@iptvnator/services/recordings';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { isStalkerPlaybackRequestLockCurrent } from './stalker-live-lock-guard';
import {
    foldSearchText,
    buildStalkerEpgMappingKey,
    Channel,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    playlistDisplayLabel,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
    shortEpgWindowSize,
    StalkerPortalItem,
    toRecordingProgramSnapshot,
    recordingStopPrograms,
    getNameSortModeLabelKey,
    NameSortMode,
    persistNameSortMode,
    restoreNameSortMode,
    sortByName,
} from '@iptvnator/shared/interfaces';
import { LiveEpgPanelComponent } from '@iptvnator/ui/epg';
import {
    AudioPlayerComponent,
    ElectronStreamHeadersService,
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
    type FullscreenChannelPanelHost,
    type PlaybackFallbackRequest,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import {
    buildCollectionUid,
    createLivePanelsController,
    LiveLayoutSidebarStateService,
    PORTAL_PLAYER,
    createLogger,
    isLiveSidebarShortcut,
    connectRemoteControl,
    getChannelZapDirection,
} from '@iptvnator/portal/shared/util';
import {
    ChannelListHiddenStateComponent,
    FavoriteFolderDialogs,
    PortalEmptyStateComponent,
    createLiveEpgPanelState,
} from '@iptvnator/portal/shared/ui';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import {
    firstNonBlankStalkerIdText,
    StalkerFavoriteItem,
    StalkerItvChannel,
    normalizeStalkerEntityId,
    stalkerCategoryLabelText,
    stalkerChannelIdentity,
} from '@iptvnator/portal/stalker/data-access';
import {
    ACTIVE_EPG_FALLBACK_SIZE,
    StalkerStore,
} from '@iptvnator/portal/stalker/data-access/store';
import {
    PanelSearchWindow,
    resolvePanelSearchScroll,
    shouldAutoFillStampedList,
} from './panel-search-window';
import { StalkerItvAllItemsComponent } from './stalker-itv-all-items.component';
import {
    EPG_PREVIEW_FETCH_SIZE,
    StalkerEpgPreviewQueue,
    mergeEpgProgramLists,
} from './stalker-live-epg-preview';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';

type StalkerPlayableChannel = StalkerPortalItem & {
    cmd?: string;
    has_files?: unknown;
};

interface StalkerActiveLivePlaybackIdentity {
    readonly sourceId: string;
    readonly contentId: string;
    readonly channel: StalkerItvChannel;
}

interface StalkerPlaybackResolutionOwner {
    readonly sourceId: string;
    readonly contentType: string;
    readonly channelId: string;
    /** `ParentalLockService.version` when the request was issued. */
    readonly lockVersion: number;
}

/** Channels rendered per "page" when the full list is served from the cache. */
const FULL_LIST_RENDER_CHUNK = 100;
const LIVE_CHANNEL_SORT_STORAGE_KEY = 'stalker-live-channel-sort-mode';

function matchesStalkerChannelTerm(
    item: StalkerItvChannel,
    term: string
): boolean {
    return foldSearchText(`${item.o_name ?? ''} ${item.name ?? ''}`).includes(
        term
    );
}

import { StalkerLiveNavigation } from './stalker-live-navigation';
import { StalkerLiveAutoOpen } from './stalker-live-auto-open';
import { StalkerWorkspaceRouteSession } from '../stalker-workspace-route-session.service';

@Component({
    selector: 'app-stalker-live-stream-layout',
    templateUrl: './stalker-live-stream-layout.component.html',
    styleUrls: ['./stalker-live-stream-layout.component.scss'],
    imports: [
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        AudioPlayerComponent,
        ChannelListItemComponent,
        ChannelListSkeletonComponent,
        LiveEpgPanelComponent,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        NgTemplateOutlet,
        ChannelListHiddenStateComponent,
        PortalEmptyStateComponent,
        StandbyPanelComponent,
        ResizableDirective,
        StalkerItvAllItemsComponent,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    providers: [
        // The fullscreen channel panel inside the player renders this
        // category's channel list (see the `fullscreenChannelPanel` template).
        {
            provide: FULLSCREEN_CHANNEL_PANEL,
            useExisting: forwardRef(() => StalkerLiveStreamLayoutComponent),
        },
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StalkerLiveStreamLayoutComponent
    implements OnDestroy, FullscreenChannelPanelHost
{
    readonly stalkerStore = inject(StalkerStore);
    private readonly router = inject(Router, { optional: true });
    private readonly parentalLock = inject(ParentalLockService);
    private readonly playlistService = inject(PlaylistsService);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly dialog = inject(MatDialog);
    private readonly streamUrlCopier = inject(ChannelStreamUrlCopier);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly streamHeaders = inject(ElectronStreamHeadersService);
    private readonly notifications = inject(NotificationService);
    private readonly translate = inject(TranslateService);
    private readonly routeSession = inject(StalkerWorkspaceRouteSession, {
        optional: true,
    });
    private readonly liveSidebarStateService = inject(
        LiveLayoutSidebarStateService
    );
    private readonly logger = createLogger('StalkerLiveStream');
    private readonly languageTick = injectTranslationTick();
    /**
     * The portal's genre name, or the store's every-item entry translated
     * in the current language: the tick re-runs this after a switch.
     */
    readonly selectedCategoryTitle = computed(() => {
        this.languageTick();
        return stalkerCategoryLabelText(
            this.stalkerStore.getSelectedCategoryLabel(),
            (key) => this.translate.instant(key)
        );
    });

    /** Channels */
    readonly isRadioMode = computed(
        () => this.stalkerStore.selectedContentType() === 'radio'
    );
    readonly itvChannels = this.stalkerStore.visibleItvChannels;
    readonly radioChannels = this.stalkerStore.radioChannels;
    /** With hidden channels: a page of nothing else still has pages after it. */
    private readonly loadedChannels = computed(() =>
        this.isRadioMode()
            ? this.radioChannels()
            : this.stalkerStore.itvChannels()
    );
    /**
     * The category in the chosen order. Sorting here, not on one view, keeps
     * the sidebar, the fullscreen panel and remote navigation in one order.
     * A paged category (radio, censored genres) only holds the pages loaded
     * so far and would reshuffle on every append, so it keeps portal order.
     */
    readonly channels = computed(() => {
        const rows = this.isRadioMode()
            ? this.radioChannels()
            : this.itvChannels();
        return this.canSortChannels()
            ? (sortByName(
                  rows,
                  this.channelSortMode(),
                  (item) => item.o_name || item.name
              ) as typeof rows)
            : rows;
    });
    readonly searchTerm = computed(() =>
        foldSearchText(this.stalkerStore.searchPhrase().trim())
    );
    /** Full-list mode: the complete channel list is cached, so search covers everything. */
    readonly isFullListMode = computed(
        () => !this.isRadioMode() && this.stalkerStore.itvFullListActive()
    );
    /**
     * True when the CURRENT category is actually served from the cache.
     * Censored (adult) genres are excluded from `get_all_channels` on most
     * portals, so they stay on the legacy paged flow (portal pagination,
     * infinite scroll) even while the full-list cache is active.
     */
    readonly isCategoryFromCache = computed(
        () =>
            !this.isRadioMode() &&
            this.stalkerStore.itvSelectedCategoryFromCache()
    );
    /** The store supplies the complete category when cached, accumulated pages otherwise.
     * Only All Items has portal-wide scope. Both search fields share this source.
     */
    private readonly searchableChannels = computed(() =>
        this.showItvAllItems() ? this.itvFullChannelList() : this.channels()
    );
    readonly channelSortMode = signal<NameSortMode>(
        restoreNameSortMode(LIVE_CHANNEL_SORT_STORAGE_KEY)
    );
    readonly channelSortLabelKey = computed(() =>
        getNameSortModeLabelKey(this.channelSortMode())
    );
    readonly channelSortModes: readonly NameSortMode[] = [
        'server',
        'name-asc',
        'name-desc',
    ];
    readonly sortModeLabelKey = getNameSortModeLabelKey;
    readonly canSortChannels = computed(() => this.isCategoryFromCache());
    readonly filteredChannels = computed(() => {
        const term = this.searchTerm();
        if (!term) {
            return this.channels();
        }

        return this.searchableChannels().filter((item) =>
            matchesStalkerChannelTerm(item, term)
        );
    });

    setChannelSortMode(mode: NameSortMode): void {
        this.channelSortMode.set(mode);
        persistNameSortMode(LIVE_CHANNEL_SORT_STORAGE_KEY, mode);
    }
    /**
     * The fullscreen panel's own search results, memoized and windowed like
     * the sidebar's rows: in full-list mode a broad term matches most of a
     * multi-thousand-channel portal, and the panel renders a component per
     * row.
     */
    private readonly panelSearch = new PanelSearchWindow<StalkerItvChannel>(
        FULL_LIST_RENDER_CHUNK,
        matchesStalkerChannelTerm
    );
    readonly isFullListLoading = computed(
        () => !this.isRadioMode() && this.stalkerStore.itvFullListLoading()
    );
    readonly fullListProgress = this.stalkerStore.itvFullListProgress;
    readonly itvFullChannelList = this.stalkerStore.itvFullChannelList;
    /**
     * All-channels grid in the main area when no category is selected yet
     * (Xtream "All Items" parity). Falls back to the "select a category"
     * placeholder on portals without a usable full list.
     */
    readonly showItvAllItems = computed(
        () =>
            !this.isRadioMode() &&
            !this.stalkerStore.selectedCategoryId() &&
            (this.stalkerStore.itvFullListActive() ||
                this.stalkerStore.itvFullListLoading())
    );
    readonly isItvOverviewVisible = computed(
        () => !this.stalkerStore.selectedItem() && this.showItvAllItems()
    );
    readonly overviewVisibleChannels = linkedSignal({
        source: () => this.stalkerStore.currentPlaylist()?._id,
        computation: (): StalkerItvChannel[] => [],
    });
    private readonly epgPreviewChannels = computed(() =>
        this.isItvOverviewVisible()
            ? this.overviewVisibleChannels()
            : this.visibleChannels()
    );
    /** Windowed render limit keeps the DOM bounded for multi-thousand channel lists. */
    private readonly renderLimit = linkedSignal({
        source: () => ({
            term: this.searchTerm(),
            category: this.stalkerStore.selectedCategoryId(),
            contentType: this.stalkerStore.selectedContentType(),
        }),
        computation: () => FULL_LIST_RENDER_CHUNK,
    });
    readonly visibleChannels = computed(() =>
        this.navigation.withRevealedItem(
            this.isCategoryFromCache() || Boolean(this.searchTerm())
                ? this.filteredChannels().slice(0, this.renderLimit())
                : this.filteredChannels()
        )
    );
    /**
     * The fullscreen panel's rows while its own search field is blank: the
     * current category, or the full cache when playback started in All Items
     * without a category. Never narrowed by the sidebar's search term.
     */
    private readonly panelIdleSource = computed(() =>
        this.showItvAllItems() ? this.itvFullChannelList() : this.channels()
    );
    private readonly panelUsesCachedRows = computed(
        () => this.isCategoryFromCache() || this.showItvAllItems()
    );
    readonly panelIdleChannels = computed(() =>
        this.panelUsesCachedRows()
            ? this.panelIdleSource().slice(0, this.renderLimit())
            : this.panelIdleSource()
    );
    /**
     * Whether {@link panelIdleChannels} can grow. Judged against the category,
     * never against the sidebar's filtered rows (`hasMoreItems`): a sidebar
     * search that fits its matches inside the render window says nothing
     * about the unfiltered rows the blank panel is showing.
     */
    readonly panelIdleHasMore = computed(() =>
        this.panelUsesCachedRows()
            ? this.panelIdleSource().length > this.renderLimit()
            : this.stalkerStore.hasMoreChannels()
    );
    readonly totalChannelCount = computed(() => this.filteredChannels().length);
    readonly hasMoreItems = computed(
        () =>
            this.visibleChannels().length < this.filteredChannels().length ||
            (!this.isCategoryFromCache() && this.stalkerStore.hasMoreChannels())
    );
    readonly isLoadingMore = signal(false);
    /**
     * Skeleton shows only while a load is genuinely in flight. An empty result
     * once loading has settled is an empty category, not a stuck spinner — the
     * full-list cache can legitimately filter a genre down to zero channels.
     */
    readonly isInitialChannelsLoading = computed(
        () =>
            !!this.stalkerStore.selectedCategoryId() &&
            this.visibleChannels().length === 0 &&
            !this.searchTerm() &&
            (this.isFullListLoading() ||
                this.stalkerStore.isPaginatedContentLoading())
    );
    /** Category is loaded but has no channels (and the user isn't searching). */
    readonly isCategoryEmpty = computed(
        () =>
            !!this.stalkerStore.selectedCategoryId() &&
            !this.searchTerm() &&
            this.visibleChannels().length === 0 &&
            !this.isInitialChannelsLoading()
    );

    readonly selectedChannelId = this.stalkerStore.selectedItvId;
    protected readonly normalizeStalkerEntityId = normalizeStalkerEntityId;

    /** Context menu (Map EPG) */
    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    private readonly channelVisibility = inject(ChannelVisibilityService);
    readonly contextMenuChannel = signal<StalkerItvChannel | null>(null);
    private contextMenuPlaylistId: string | undefined;
    private readonly folderStore = inject(FavoriteChannelFoldersService);
    private readonly folderDialogs = inject(FavoriteFolderDialogs);
    readonly showFavoriteFolderMenu = computed(
        () => this.folderStore.folders().length > 0
    );
    readonly isElectron = this.runtime.isElectron;
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    get supportsEpgMapping(): boolean {
        return this.epgPreferences.enabled() && this.runtime.supportsEpgMapping;
    }
    readonly openStreamOnDoubleClick = computed(() =>
        this.settingsStore.openStreamOnDoubleClick()
    );

    /** Player */
    readonly usesEmbeddedPlayer = computed(() =>
        this.portalPlayer.isEmbeddedPlayer()
    );
    readonly activePlayback = signal<ResolvedPortalPlayback | null>(null);
    private readonly activePlaybackIdentity =
        signal<StalkerActiveLivePlaybackIdentity | null>(null);
    readonly playbackSessionKey = computed(() => {
        const identity = this.activePlaybackIdentity();
        return identity
            ? createPlaybackSessionKey({
                  kind: 'live',
                  sourceId: identity.sourceId,
                  contentId: identity.contentId,
              })
            : '';
    });
    readonly streamUrl = computed(() => this.activePlayback()?.streamUrl ?? '');
    readonly activePlaybackTitle = computed(
        () =>
            this.activePlayback()?.title ||
            this.stalkerStore.selectedItem()?.o_name ||
            this.stalkerStore.selectedItem()?.name ||
            ''
    );
    readonly activePlaybackArtwork = computed(
        () =>
            this.activePlayback()?.thumbnail ||
            this.stalkerStore.selectedItem()?.logo ||
            this.stalkerStore.selectedItem()?.cover ||
            ''
    );

    /** EPG */
    /** Short-EPG panel fallback, tagged with the channel it was fetched for. */
    readonly fallbackEpgPrograms = signal<{
        channelId: string;
        programs: EpgProgram[];
    } | null>(null);
    readonly isLoadingFallbackEpg = signal(false);
    // Merged, not either/or: some portals' bulk get_epg_info carries only
    // future programmes, so a non-empty bulk list can still miss the one
    // airing now — the short-EPG fallback fills exactly that gap. The merge
    // is scoped to the fallback's own channel: a channel switch moves the
    // selection synchronously while the old fallback is only replaced once
    // the new channel's EPG load runs, and an unscoped merge would mix the
    // previous channel's programmes into the new panel meanwhile.
    readonly activeEpgPrograms = computed(() => {
        const fallback = this.fallbackEpgPrograms();
        const selectedId = this.selectedChannelId();
        const fallbackPrograms =
            fallback &&
            selectedId &&
            fallback.channelId === normalizeStalkerEntityId(selectedId)
                ? fallback.programs
                : [];
        return mergeEpgProgramLists(
            this.stalkerStore.selectedItvEpgPrograms(),
            fallbackPrograms
        );
    });
    /**
     * 30 s clock read by `currentProgram`: `findCurrentProgram` compares
     * against Date.now(), which a computed would otherwise cache — a
     * recording started after an EPG boundary (or the panel summary and
     * external-player metadata reading this) would keep the previous show.
     */
    private readonly epgClockTick = signal(0);
    private epgClockTimer: ReturnType<typeof setInterval> | null = null;
    readonly currentProgram = computed(() => {
        this.epgClockTick();
        return this.findCurrentProgram(this.activeEpgPrograms());
    });
    private readonly recordingsService = inject(RecordingsService);
    /** Channel/EPG snapshot for the embedded-MPV recording tracker. */
    readonly recordingMetadata = computed<RecordingStartMetadata | null>(() => {
        const selectedItem = this.stalkerStore.selectedItem();
        if (!selectedItem?.id) {
            return null;
        }
        const playlist = this.stalkerStore.currentPlaylist();
        const selectedType = this.stalkerStore.selectedContentType();
        // ITV only: the bulk EPG cache is ITV-keyed and Ministra reuses small
        // integer ids across itv/radio, so a radio recording gets no program.
        const program =
            selectedType === 'itv' ? (this.currentProgram() ?? null) : null;
        return {
            channelName:
                selectedItem.o_name?.trim() ||
                selectedItem.name?.trim() ||
                'Live TV',
            channelLogoUrl: this.activePlaybackArtwork() || undefined,
            playlistId: playlist?._id,
            playlistName: playlistDisplayLabel(playlist?.title) || undefined,
            sourceType: 'stalker',
            epgChannelId: playlist?._id
                ? buildStalkerEpgMappingKey(
                      playlist._id,
                      String(selectedItem.id)
                  )
                : undefined,
            currentProgram: program
                ? toRecordingProgramSnapshot(program)
                : undefined,
        };
    });

    /** Stop enrichment: programs overlapping the recorded window. */
    onRecordingStopped(event: RecordingStoppedEvent): void {
        if (this.stalkerStore.selectedContentType() !== 'itv') {
            return;
        }
        const programs = recordingStopPrograms(
            event,
            this.recordingMetadata(),
            this.activeEpgPrograms(),
            this.epgOffsetMinutes()
        );
        if (programs.length === 0) {
            return;
        }
        void this.recordingsService.updatePrograms(event.targetPath, programs);
    }
    readonly epgPanel = createLiveEpgPanelState();
    readonly epgOffsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;
    // `viewChild()` must be a direct field initializer for the compiler to
    // register the query, so the refs live here and feed the controller.
    private readonly showCategoriesButton = viewChild('showCategoriesButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly categoryDropdownButton = viewChild('categoryDropdown', {
        read: ElementRef<HTMLElement>,
    });
    private readonly restoreButton = viewChild('restoreButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly contentShowCategoriesButton = viewChild(
        'contentShowCategoriesButton',
        { read: ElementRef<HTMLElement> }
    );
    private readonly overview = viewChild(StalkerItvAllItemsComponent);
    // Nested panel levels, category dropdown bridge and focus handoff; the
    // template binds to it directly.
    readonly livePanels = createLivePanelsController({
        surface: 'portal',
        showCategoriesButton: computed(
            () =>
                this.showCategoriesButton() ??
                this.overview()?.showCategoriesButton() ??
                this.contentShowCategoriesButton()
        ),
        categoryDropdownButton: this.categoryDropdownButton,
        restoreButton: computed(
            () => this.overview()?.restoreButton() ?? this.restoreButton()
        ),
    });
    /**
     * Folded categories rail with no channels header to carry the way back
     * (and no all-items header either): the placeholder or a playing channel.
     */
    readonly showContentCategoriesButton = computed(
        () =>
            this.livePanels.isCategoriesRailFolded() &&
            !this.stalkerStore.selectedCategoryId() &&
            !this.isItvOverviewVisible()
    );
    readonly isSidebarCollapsed = this.livePanels.isSidebarCollapsed;
    readonly liveEpgPanelSummary = computed(() =>
        this.toLiveEpgPanelSummary(this.currentProgram())
    );
    readonly controlledChannel = computed<Channel | null>(() => {
        const selectedType = this.stalkerStore.selectedContentType();
        const selectedItem = this.stalkerStore.selectedItem();
        if (selectedType !== 'itv' || !selectedItem?.id) {
            return null;
        }

        const channelId = normalizeStalkerEntityId(selectedItem.id);
        const channelName = selectedItem.o_name || selectedItem.name || '';

        return {
            id: channelId,
            name: channelName,
            url: this.streamUrl() || String(selectedItem.cmd ?? ''),
            group: { title: '' },
            tvg: {
                id: channelId,
                name: channelName,
                url: '',
                logo: selectedItem.logo ?? '',
                rec: '',
            },
            http: {
                referrer: '',
                'user-agent': '',
                origin: '',
            },
            radio: 'false',
            epgParams: '',
        };
    });
    readonly isLoadingEpg = computed(
        () =>
            this.stalkerStore.isLoadingBulkItvEpg() ||
            this.isLoadingFallbackEpg()
    );

    /** Channel list EPG preview */
    epgPreviewPrograms = new Map<string | number, EpgProgram>();
    currentProgramsProgress = new Map<string | number, number>();
    private readonly cdr = inject(ChangeDetectorRef);
    /** Short-EPG fallback for rows the bulk guide cannot answer. */
    private readonly epgPreviewQueue = new StalkerEpgPreviewQueue({
        // The window is widened under a negative display offset so it still
        // reaches the programme on air; see shortEpgWindowSize.
        fetchPrograms: async (channelId) =>
            (
                await this.stalkerStore.fetchChannelEpg(
                    channelId,
                    shortEpgWindowSize(
                        this.epgOffsetMinutes(),
                        EPG_PREVIEW_FETCH_SIZE
                    )
                )
            ).map((item) => this.toProgram(item, channelId)),
        onPrograms: (channelId, programs) =>
            this.applyFallbackPreviewPrograms(channelId, programs),
        epgOffsetMinutes: () => this.epgOffsetMinutes(),
    });

    /** Favorites */
    readonly favorites = new Map<string | number, boolean>();

    /**
     * Scroll. The channel list template is stamped twice — in the sidebar and
     * in the player's fullscreen channel panel — so every instance gets the
     * infinite-scroll listener.
     */
    readonly scrollContainers = viewChildren<ElementRef>('scrollContainer');
    private scrollListener: (() => void) | null = null;

    private readonly fullscreenChannelPanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenChannelPanel');
    /** FULLSCREEN_CHANNEL_PANEL: the current category's list, unless opted out. */
    readonly panelTemplate = computed(() =>
        this.settingsStore.fullscreenChannelPanel?.() === false
            ? null
            : (this.fullscreenChannelPanelTemplate() ?? null)
    );
    readonly panelTitle = computed(() => this.selectedCategoryTitle() ?? '');
    readonly navigation = new StalkerLiveNavigation({
        store: this.stalkerStore,
        router: inject(Router, { optional: true }),
        sidebar: this.liveSidebarStateService,
        rows: (term) => this.navigationRows(term),
        play: (item) => {
            void this.playChannel(item, true, 'preserve');
        },
        revealRow: (id) => this.revealPlayingRow(id),
        loading: () =>
            this.isLoadingMore() ||
            this.stalkerStore.isPaginatedContentLoading(),
    });
    /** Arrival handoff: select and play `openStalkerLiveItemId` (see the class). */
    readonly autoOpen = new StalkerLiveAutoOpen({
        store: this.stalkerStore,
        router: inject(Router, { optional: true }),
        destroyRef: inject(DestroyRef),
        sidebar: this.liveSidebarStateService,
        routeReady: () => this.routeSession?.isReady() ?? true,
        play: (item) => {
            void this.playChannel(item, true);
        },
    });
    private epgPreviewRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    private disconnectRemoteControl?: () => void;
    private epgLoadRequestId = 0;
    private playbackRequestId = 0;
    /** Stream URL of the radio playback whose header override this layout configured. */
    private radioHeaderScopeUrl: string | null = null;
    private readonly playbackResolution = signal<{
        ownerKey: string;
        promise: Promise<ResolvedPortalPlayback>;
    } | null>(null);
    private lastPlaylistId: string | null | undefined = undefined;
    private favoritesRequestId = 0;
    favoritesReady = false;

    constructor() {
        void this.folderStore.load().catch(() => undefined);
        this.epgClockTimer = setInterval(
            () => this.epgClockTick.update((tick) => tick + 1),
            30_000
        );

        // The parental lock clears the store selection from outside this
        // layout when the playing channel's genre is withheld
        // (ParentalLockEnforcementService). The template mounts the player
        // only with a selection, so the playback held here is dropped too
        // instead of resurfacing with the next selection.
        effect(() => {
            if (this.stalkerStore.selectedItem()) {
                return;
            }
            untracked(() => {
                if (this.activePlayback()) {
                    this.clearActivePlayback();
                }
            });
        });

        // Load favorites for current playlist
        const destroyRef = inject(DestroyRef);
        const refreshFavorites = () => {
            const requestId = ++this.favoritesRequestId;
            const playlistId = this.stalkerStore.currentPlaylist()?._id;
            if (playlistId) {
                this.playlistService
                    .getPortalFavorites(playlistId)
                    .pipe(takeUntilDestroyed(destroyRef))
                    .subscribe({
                        next: (favs) => {
                            if (
                                requestId !== this.favoritesRequestId ||
                                playlistId !==
                                    this.stalkerStore.currentPlaylist()?._id
                            )
                                return;
                            this.favorites.clear();
                            this.favoritesReady = true;
                            favs.forEach((fav: StalkerFavoriteItem) => {
                                const reference = stalkerFavoriteReference(
                                    fav as StalkerPortalItem
                                );
                                if (
                                    reference &&
                                    reference.kind !==
                                        (this.isRadioMode() ? 'radio' : 'live')
                                )
                                    return;
                                if (fav.id !== undefined) {
                                    this.favorites.set(
                                        normalizeStalkerEntityId(fav.id),
                                        true
                                    );
                                }
                            });
                            // OnPush: the Map changed outside any template event.
                            this.cdr.markForCheck();
                        },
                        error: () => {
                            /* Keep unknown incoming membership unavailable until a retry. */
                        },
                    });
            }
        };
        const profileSwitched = () => {
            this.favoritesRequestId++;
            this.favorites.clear();
            this.favoritesReady = false;
            this.cdr.markForCheck();
            refreshFavorites();
        };
        window.addEventListener('iptvnator-profile-switched', profileSwitched);
        destroyRef.onDestroy(() =>
            window.removeEventListener(
                'iptvnator-profile-switched',
                profileSwitched
            )
        );
        window.addEventListener(
            'iptvnator-favorites-changed',
            refreshFavorites
        );
        destroyRef.onDestroy(() =>
            window.removeEventListener(
                'iptvnator-favorites-changed',
                refreshFavorites
            )
        );

        // Start the full ITV channel list load as soon as the Live TV section
        // is entered (not on the first category click), so the all-channels
        // grid and the category count badges are available immediately.
        effect(() => {
            const contentType = this.stalkerStore.selectedContentType();
            const playlist = this.stalkerStore.currentPlaylist();
            if (contentType === 'itv' && playlist) {
                untracked(() => this.stalkerStore.preloadItvChannels());
            }
        });

        // Reset channels/page on category change. When the new category is
        // served from the cache, the content loader re-serves the filtered
        // list synchronously, so clearing here would just clobber it (the
        // reset effect runs after the store resource) and leave the list stuck
        // empty. Categories on the legacy paged flow — cold cache AND censored
        // genres missing from the cache — still clear to avoid flashing the
        // previous category's channels during the async fetch.
        effect(() => {
            const contentType = this.stalkerStore.selectedContentType();
            this.stalkerStore.selectedCategoryId();
            this.panelSearch.clear();
            this.isLoadingMore.set(false);
            untracked(() => {
                if (contentType === 'radio') {
                    this.stalkerStore.setRadioChannels([]);
                } else if (!this.stalkerStore.itvSelectedCategoryFromCache()) {
                    this.stalkerStore.setItvChannels([]);
                }
                this.stalkerStore.setPage(0);
                this.clearEpgPreviewMaps();
            });
        });

        // The panel's short-EPG fallback belongs to the SELECTED channel, not
        // to the category: a category switch only re-filters the sidebar while
        // the selected channel keeps playing (Xtream parity), so its panel
        // programmes — and a fallback load still in flight — must survive it.
        // Leaving the section (itv ↔ radio) is different: the route session
        // clears the selection there, and an abandoned request must not settle
        // its loading flag into the next view, so that transition still
        // invalidates the request and drops the fallback.
        effect(() => {
            this.stalkerStore.selectedContentType();
            untracked(() => {
                this.epgLoadRequestId += 1;
                this.fallbackEpgPrograms.set(null);
                this.isLoadingFallbackEpg.set(false);
            });
        });

        // Reset loading state when channels load and keep preview data in sync with bulk EPG.
        effect(() => {
            this.epgClockTick();
            const channels = this.epgPreviewChannels();
            // A page landing ends the in-flight state whether or not the
            // sidebar's search shows any of it — the fullscreen panel's own
            // search may be what asked for that page — and every stamped
            // list gets its fill check; the sidebar copy's gate on its search
            // term lives in checkIfNeedsMoreContent.
            if (this.loadedChannels().length > 0) {
                this.isLoadingMore.set(false);
                setTimeout(() => this.checkIfNeedsMoreContent(), 100);
            }

            if (this.isRadioMode() || !this.supportsProviderEpg) {
                this.clearEpgPreviewMaps();
                // Supersede the queue too — an abandoned ITV view must not
                // keep spending portal requests on rows that are gone.
                this.epgPreviewQueue.sync([]);
                this.cdr.markForCheck();
                return;
            }

            this.syncBulkEpgPreviews(channels);

            // Overlay manual EPG mappings for the rendered channels; the
            // store dedupes per channel id, so this is cheap on rerenders.
            if (this.supportsEpgMapping && channels.length > 0) {
                const channelIds = channels.map((channel) => channel.id);
                untracked(
                    () => void this.stalkerStore.applyMappedItvEpg(channelIds)
                );
            }
        });

        effect(() => {
            const playlistId = this.stalkerStore.currentPlaylist()?._id ?? null;
            if (playlistId === this.lastPlaylistId) {
                return;
            }

            this.lastPlaylistId = playlistId;
            untracked(profileSwitched);
            this.epgLoadRequestId += 1;
            this.fallbackEpgPrograms.set(null);
            this.isLoadingFallbackEpg.set(false);
            // Channel ids are only unique per portal — cached previews of the
            // previous playlist must not leak into the new one.
            this.epgPreviewQueue.reset();
            this.stalkerStore.clearBulkItvEpgCache();
        });

        // Load the bulk ITV EPG as soon as overview or category channels exist
        // — not only after the first channel is played — so the per-channel
        // "now playing" previews in the list and the EPG panel populate
        // immediately. Registered AFTER the playlist-change effect above so a
        // portal switch clears the stale cache first and this then refills it;
        // ensureBulkItvEpg de-duplicates and reuses the cache, so this is safe
        // to fire on every channel-list change.
        effect(() => {
            const hasChannels =
                this.itvChannels().length > 0 ||
                (this.showItvAllItems() &&
                    this.itvFullChannelList().length > 0);
            const playlistId = this.stalkerStore.currentPlaylist()?._id;
            if (
                this.isRadioMode() ||
                !this.supportsProviderEpg ||
                !hasChannels ||
                !playlistId
            ) {
                return;
            }

            untracked(() => void this.stalkerStore.ensureBulkItvEpg(168));
        });

        // Setup scroll listeners when list containers become available
        effect(() => {
            if (this.scrollContainers().length > 0) {
                this.setupScrollListener();
            }
        });

        effect(() => {
            const remoteControl = this.remoteControlBridge;
            if (!remoteControl?.updateRemoteControlStatus) {
                return;
            }

            const selectedItem = this.navigation.activeItem();
            const selectedType = this.stalkerStore.selectedContentType();
            const channels = this.navigation.channels();

            // Radio shares this layout and its remote channel handlers, so
            // it must publish live status too — otherwise the remote shows
            // "waiting for playback" while its commands keep working.
            if (
                (selectedType !== 'itv' && selectedType !== 'radio') ||
                !selectedItem?.id
            ) {
                remoteControl.updateRemoteControlStatus({
                    portal: 'stalker',
                    isLiveView: false,
                    supportsVolume: false,
                });
                return;
            }

            // String-normalized comparison: radio ids ("radio-1") and other
            // non-numeric portal ids would turn into NaN under Number().
            const selectedId = normalizeStalkerEntityId(selectedItem.id);
            const currentIndex = channels.findIndex(
                (item) => normalizeStalkerEntityId(item.id) === selectedId
            );
            // ITV only: selectedItvEpgPrograms is fed by the ITV-keyed bulk
            // EPG cache, which survives itv→radio navigation. Ministra
            // assigns small integer ids to itv and radio independently, so a
            // radio station's id routinely collides with an unrelated TV
            // channel's programmes.
            const currentProgram =
                selectedType === 'itv' ? this.currentProgram() : null;

            remoteControl.updateRemoteControlStatus({
                portal: 'stalker',
                isLiveView: true,
                channelName: selectedItem.o_name || selectedItem.name,
                channelNumber: currentIndex >= 0 ? currentIndex + 1 : undefined,
                epgTitle: currentProgram?.title,
                epgStart: currentProgram?.start,
                epgEnd: currentProgram?.stop,
                supportsVolume: false,
            });
        });

        this.disconnectRemoteControl = connectRemoteControl(
            this.remoteControlBridge,
            {
                channelChange: (...args) =>
                    this.handleRemoteChannelChange(...args),
                command: (command) => this.handleRemoteControlCommand(command),
            }
        );
    }

    ngOnDestroy() {
        this.navigation.reset();
        this.disconnectRemoteControl?.();
        this.removeScrollListener();
        if (this.epgClockTimer !== null) {
            clearInterval(this.epgClockTimer);
            this.epgClockTimer = null;
        }
        if (this.epgPreviewRefreshTimer !== null) {
            clearTimeout(this.epgPreviewRefreshTimer);
            this.epgPreviewRefreshTimer = null;
        }
        this.epgPreviewQueue.destroy();
        // Invalidate any playback continuation still awaiting its header
        // IPC, then drop the radio credentials — they must not outlive this
        // layout. The service no-ops when a newer playback already owns the
        // override slot.
        this.playbackRequestId += 1;
        this.streamHeaders.clear(this.radioHeaderScopeUrl);
        this.clearActivePlayback();
    }

    isSelectedChannel(item: StalkerItvChannel): boolean {
        return (
            this.selectedChannelId() === this.normalizeStalkerEntityId(item.id)
        );
    }

    async playChannel(
        item: StalkerItvChannel,
        startPlayback = !this.settingsStore.openStreamOnDoubleClick(),
        navigationContext?: Signal<string> | 'preserve'
    ) {
        const commitNavigation = this.navigation.prepare(
            item,
            navigationContext
        );
        const requestId = ++this.playbackRequestId;
        const channelId = normalizeStalkerEntityId(item.id);
        const sourceId = normalizeStalkerEntityId(
            this.stalkerStore.currentPlaylist()?._id
        );
        const contentType = this.stalkerStore.selectedContentType();
        const lockVersion = this.parentalLock.version();
        const isRadioMode = this.isRadioMode();
        const deferSelection = !isRadioMode && this.usesEmbeddedPlayer();
        // Inline video retains its stream during resolution. Keep selection,
        // EPG and recording metadata paired with that stream until commit.
        if (!deferSelection) this.stalkerStore.setSelectedItem(item);
        const expectedSelectedId = this.selectedChannelId();
        this.ensureChannelWithinRenderWindow(channelId);
        // A previously owned radio override must not survive into a
        // selection that never mounts a player surface of its own — external
        // video playback and failed resolutions would otherwise keep the old
        // radio credentials installed for that origin.
        this.streamHeaders.clear(this.radioHeaderScopeUrl);
        this.radioHeaderScopeUrl = null;

        try {
            const playback = await this.resolvePlaybackForChannel(
                item,
                { sourceId, contentType, channelId, lockVersion },
                isRadioMode
            );
            const owner = { sourceId, contentType, channelId, lockVersion };
            if (
                !this.isPlaybackRequestCurrent(
                    requestId,
                    owner,
                    expectedSelectedId
                )
            ) {
                return;
            }

            if (isRadioMode) {
                // The radio branch renders the dedicated audio player, not
                // WebPlayerViewComponent, so the scoped Electron header
                // override (portal cookie/token for auth-gated streams) must
                // be configured here BEFORE the audio element gets the URL.
                // Ownership is claimed synchronously, before awaiting the
                // IPC: if this layout is destroyed while the apply is still
                // in flight, ngOnDestroy must already know which stream's
                // override to clear — otherwise the credentials would
                // outlive the route.
                const headerSync = this.streamHeaders.apply(playback);
                this.radioHeaderScopeUrl = playback.streamUrl;
                const stillCurrent = headerSync ? await headerSync : true;
                if (
                    !stillCurrent ||
                    !this.isPlaybackRequestCurrent(
                        requestId,
                        owner,
                        expectedSelectedId
                    )
                ) {
                    return;
                }
                commitNavigation();
                this.setActivePlayback(playback, null);
                return;
            }

            if (deferSelection && (!sourceId || !channelId)) return;
            commitNavigation();
            if (deferSelection) {
                this.stalkerStore.setSelectedItem(item);
            }

            if (this.supportsProviderEpg) {
                void this.loadEpgForChannel(item);
            }

            if (this.usesEmbeddedPlayer()) {
                if (!sourceId || !channelId) return;
                this.setActivePlayback(playback, {
                    sourceId,
                    contentId: channelId,
                    channel: item,
                });
            } else if (startPlayback) {
                void this.portalPlayer.openResolvedPlayback(playback, true);
            }
        } catch (error) {
            if (
                !this.isPlaybackRequestCurrent(
                    requestId,
                    { sourceId, contentType, channelId, lockVersion },
                    expectedSelectedId
                )
            ) {
                return;
            }

            this.logger.error('Playback failed', error);
            this.notifications.error(
                error instanceof Error && error.message === 'nothing_to_play'
                    ? 'PORTALS.CONTENT_NOT_AVAILABLE'
                    : 'PORTALS.PLAYBACK_ERROR'
            );
        }
    }

    private resolvePlaybackForChannel(
        item: StalkerItvChannel,
        owner: StalkerPlaybackResolutionOwner,
        isRadioMode: boolean
    ): Promise<ResolvedPortalPlayback> {
        const ownerKey = JSON.stringify(owner);
        const current = this.playbackResolution();
        if (current?.ownerKey === ownerKey) return current.promise;

        const playableItem = this.toPlayableChannel(item);
        const promise = isRadioMode
            ? this.stalkerStore.resolveRadioPlayback(playableItem)
            : this.stalkerStore.resolveItvPlayback(playableItem);
        this.playbackResolution.set({ ownerKey, promise });

        const cleanup = () => {
            if (this.playbackResolution()?.promise === promise) {
                this.playbackResolution.set(null);
            }
        };

        void promise.then(cleanup, cleanup);

        return promise;
    }

    private isPlaybackRequestCurrent(
        requestId: number,
        owner: StalkerPlaybackResolutionOwner,
        expectedSelectedId: string | undefined
    ): boolean {
        return (
            requestId === this.playbackRequestId &&
            // A relock while the stream resolved: the deferred selection
            // means the enforcement service had nothing to clear yet.
            isStalkerPlaybackRequestLockCurrent(
                owner.lockVersion,
                this.parentalLock.version(),
                this.parentalLock.active()
            ) &&
            this.selectedChannelId() === expectedSelectedId &&
            normalizeStalkerEntityId(
                this.stalkerStore.currentPlaylist()?._id
            ) === owner.sourceId &&
            this.stalkerStore.selectedContentType() === owner.contentType
        );
    }

    private setActivePlayback(
        playback: ResolvedPortalPlayback,
        identity: StalkerActiveLivePlaybackIdentity | null
    ): void {
        this.activePlaybackIdentity.set(identity);
        this.activePlayback.set(playback);
    }

    private clearActivePlayback(): void {
        this.activePlaybackIdentity.set(null);
        this.activePlayback.set(null);
    }

    readonly resolveFreshLivePlayback = {
        available: () =>
            this.activePlaybackIdentity()?.sourceId ===
                normalizeStalkerEntityId(
                    this.stalkerStore.currentPlaylist()?._id
                ) &&
            !this.isRadioMode() &&
            !this.playbackResolution(),
        resolve: () => this.renewLivePlayback(),
        selectionRevision: () => this.playbackRequestId,
    };

    private async renewLivePlayback(): Promise<ResolvedPortalPlayback | null> {
        const identity = this.activePlaybackIdentity();
        if (!identity || !this.resolveFreshLivePlayback.available())
            return null;
        const requestId = this.playbackRequestId;
        const owner = {
            sourceId: identity.sourceId,
            contentType: this.stalkerStore.selectedContentType(),
            channelId: identity.contentId,
            lockVersion: this.parentalLock.version(),
        };
        const selected = this.selectedChannelId();
        const isCurrent = () =>
            this.activePlaybackIdentity() === identity &&
            this.isPlaybackRequestCurrent(requestId, owner, selected);
        if (!isCurrent()) return null;
        try {
            const playback = await this.stalkerStore.resolveItvPlayback(
                this.toPlayableChannel(identity.channel),
                { freshLink: true }
            );
            return isCurrent() ? playback : null;
        } catch (error) {
            if (isCurrent()) throw error;
            return null;
        }
    }

    toggleFavorite(item: StalkerItvChannel) {
        if (this.favoritesReady === false) return;
        const owner = personalScopeGeneration();
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        const providerId = firstNonBlankStalkerIdText(item.stream_id, item.id);
        const itemId = this.favorites.has(providerId)
            ? providerId
            : normalizeStalkerEntityId(item.id);
        const favorite = {
            ...this.toPlayableChannel(item),
            category_id: this.isRadioMode() ? 'radio' : 'itv',
            title: item.o_name || item.name,
            cover: item.logo,
            added_at: new Date().toISOString(),
        };
        if (this.favorites.has(itemId)) {
            this.stalkerStore.removeFromFavorites(
                itemId,
                () => {
                    if (
                        owner !== personalScopeGeneration() ||
                        this.stalkerStore.currentPlaylist()?._id !== playlistId
                    )
                        return;
                    this.favoritesRequestId++;
                    this.favorites.delete(itemId);
                    this.cdr.markForCheck();
                },
                { ...favorite, id: itemId }
            );
        } else {
            this.stalkerStore.addToFavorites(favorite, () => {
                if (
                    owner !== personalScopeGeneration() ||
                    this.stalkerStore.currentPlaylist()?._id !== playlistId
                )
                    return;
                this.favoritesRequestId++;
                this.favorites.set(providerId, true);
                this.cdr.markForCheck();
            });
        }
    }

    /**
     * Cached categories and search results are windowed to `renderLimit`. When a
     * channel beyond that window is selected (remote channel-up/down, numeric
     * select), grow the window so the selection is actually in the DOM and can
     * be highlighted/scrolled to instead of drifting off-window.
     */
    private ensureChannelWithinRenderWindow(channelId: string): void {
        if (this.visibleChannels().length === this.filteredChannels().length) {
            return;
        }

        const index = this.filteredChannels().findIndex(
            (item) => normalizeStalkerEntityId(item.id) === channelId
        );
        if (index < 0 || index < this.renderLimit()) {
            return;
        }

        const needed =
            Math.ceil((index + 1) / FULL_LIST_RENDER_CHUNK) *
            FULL_LIST_RENDER_CHUNK;
        this.renderLimit.set(Math.max(this.renderLimit(), needed));
    }

    /**
     * Rows for one stamped list instance. The fullscreen panel's instance
     * searches with its own term over the same channels the sidebar search
     * covers, windowed by {@link PanelSearchWindow} (its scroll container
     * grows that window, see `setupScrollListener`); without one, every
     * instance shows the sidebar's windowed rows.
     */
    channelsForList(panelSearchTerm?: Signal<string>): StalkerItvChannel[] {
        const term = foldSearchText(panelSearchTerm?.().trim() ?? '');
        if (!term) {
            if (!panelSearchTerm) {
                return this.visibleChannels();
            }
            // The panel copy with a blank field shows the category as is:
            // the sidebar's own search term stays out of it, or the panel
            // would show an unexplained subset (or an empty state) under an
            // empty search box. Only this copy owns the window, and it is
            // cleared here rather than on the sidebar's every render.
            this.panelSearch.clear();
            return this.panelIdleChannels();
        }

        // A new term renders a fresh result the user cannot have scrolled yet;
        // once it is on screen, a result too short to overflow must still
        // reach provider pagination (see checkIfNeedsMoreContent). Scheduled,
        // not run here: this is called from the template.
        if (term !== this.panelSearch.activeTerm()) {
            setTimeout(() => this.checkIfNeedsMoreContent(), 100);
        }
        return this.panelSearch.rows(term, this.searchableChannels());
    }

    /**
     * A search has no rows yet, but channels are still arriving (an uncached
     * category, the full list, a further page): too early to call it empty.
     */
    readonly isSearchResultPending = computed(
        () =>
            !!this.searchTerm() &&
            this.visibleChannels().length === 0 &&
            (this.isFullListLoading() ||
                this.isLoadingMore() ||
                this.stalkerStore.isPaginatedContentLoading())
    );

    /** The sidebar's search matched nothing: there is no channel to select. */
    readonly searchMatchedNothing = computed(
        () =>
            !!this.searchTerm() &&
            !this.isSearchResultPending() &&
            this.visibleChannels().length === 0
    );

    /** Drops the header search (`q`); the shell's box follows the URL. */
    clearSearch(): void {
        void this.router?.navigate([], {
            queryParams: { q: null },
            queryParamsHandling: 'merge',
        });
    }

    /** Whether the given stamped copy is showing search results. */
    hasSearchTerm(panelSearchTerm?: Signal<string>): boolean {
        return panelSearchTerm
            ? Boolean(panelSearchTerm().trim())
            : Boolean(this.searchTerm());
    }

    loadMore() {
        if (this.visibleChannels().length < this.filteredChannels().length) {
            this.growRenderWindow();
            return;
        }
        if (this.isCategoryFromCache()) return;
        this.loadNextChannelPage();
    }

    private loadNextChannelPage(): void {
        // Legacy portal pagination — also used for censored (adult) genres
        // that are absent from the full-list cache.
        if (this.isLoadingMore() || !this.stalkerStore.hasMoreChannels())
            return;
        if (this.stalkerStore.isPaginatedContentLoading()) return;
        this.isLoadingMore.set(true);
        const nextPage = this.stalkerStore.page() + 1;
        this.stalkerStore.setPage(nextPage);
    }

    /**
     * The fullscreen panel's blank-field copy reached its end: grow it against
     * the category. `loadMore()` would consult `hasMoreItems`, which the
     * sidebar's search can turn false while the panel still has rows to show.
     */
    loadMoreForPanel(): void {
        if (this.isLoadingMore() || !this.panelIdleHasMore()) return;
        if (this.panelUsesCachedRows()) {
            this.growRenderWindow();
            return;
        }
        this.loadNextChannelPage();
    }

    private growRenderWindow(): void {
        this.renderLimit.update((limit) => limit + FULL_LIST_RENDER_CHUNK);
    }

    refreshChannels(): void {
        void this.stalkerStore.refreshItvChannels();
    }

    handleRadioChannelSwitch(direction: 'next' | 'previous'): void {
        this.handleAdjacentChannelChange(direction === 'next' ? 'down' : 'up');
    }

    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        const zap = getChannelZapDirection(
            event,
            this.hostElement.nativeElement
        );
        if (zap) {
            // Nothing to step from until a channel is selected.
            if (!this.navigation.activeItem()) return;
            event.preventDefault();
            this.handleAdjacentChannelChange(zap);
            return;
        }
        if (isLiveSidebarShortcut(event, this.hostElement.nativeElement)) {
            event.preventDefault();
            this.livePanels.toggleSidebar();
        }
    }

    // ── Context menu (Map EPG) ─────────────────────────────────────

    onChannelContextMenu(channel: StalkerItvChannel, event: MouseEvent): void {
        this.contextMenuChannel.set(channel);
        this.contextMenuPlaylistId = this.stalkerStore.currentPlaylist()?._id;
        this.channelContextMenu().open(event);
    }

    isLiveFavorite(channel: StalkerItvChannel): boolean {
        return (
            this.favorites.has(
                firstNonBlankStalkerIdText(channel.stream_id, channel.id)
            ) || this.favorites.has(normalizeStalkerEntityId(channel.id))
        );
    }

    /** The portal issues a short-lived link per request: one is asked for here. */
    copyStreamUrl(): void {
        const channel = this.contextMenuChannel();
        if (!channel) return;

        const playable = this.toPlayableChannel(channel);
        const playback = this.isRadioMode()
            ? this.stalkerStore.resolveRadioPlayback(playable)
            : this.stalkerStore.resolveItvPlayback(playable);
        void this.streamUrlCopier.copy(
            playback.then((resolved) => resolved.streamUrl)
        );
    }

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) return;

        ChannelDetailsDialogComponent.openForPortal(
            this.dialog,
            toPortalChannelDetails({
                id: firstNonBlankStalkerIdText(channel.stream_id, channel.id),
                name: channel.o_name || channel.name || '',
                logo: channel.logo,
                category: this.categoryTitleOf(channel),
                playlistId: this.stalkerStore.currentPlaylist()?._id,
            })
        );
    }

    /**
     * The channel's own category: the list may be every channel of the
     * portal, whose title names the list. Radio has no categories.
     */
    private categoryTitleOf(channel: StalkerItvChannel): string | null {
        if (this.isRadioMode()) return null;
        const genreId = String(channel.tv_genre_id ?? '').trim();
        const category = genreId
            ? this.stalkerStore
                  .itvCategories()
                  .find((item) => String(item.category_id) === genreId)
            : undefined;
        return category?.category_name?.trim() || null;
    }

    favoriteFolderMenuAction(): FavoriteFolderMenuAction | null {
        const channel = this.contextMenuChannel();
        if (
            !this.showFavoriteFolderMenu() ||
            !channel ||
            !this.contextMenuPlaylistId ||
            this.stalkerStore.currentPlaylist()?._id !==
                this.contextMenuPlaylistId
        )
            return null;

        return this.isLiveFavorite(channel) ? 'move' : 'add';
    }

    async openFavoriteFolderMenu(
        action: FavoriteFolderMenuAction
    ): Promise<void> {
        const channel = this.contextMenuChannel();
        const playlist = this.stalkerStore.currentPlaylist();
        if (!channel || !playlist || this.favoriteFolderMenuAction() !== action)
            return;

        const providerId = firstNonBlankStalkerIdText(
            channel.stream_id,
            channel.id
        );
        const originalId = normalizeStalkerEntityId(channel.id);
        const stalkerId =
            this.favorites.has(originalId) && !this.favorites.has(providerId)
                ? originalId
                : providerId;
        if (!stalkerId) return;
        const kind = this.isRadioMode() ? 'radio' : 'itv';
        const changed = await this.folderDialogs.move(
            [
                {
                    uid: buildCollectionUid('stalker', playlist._id, stalkerId),
                    sourceType: 'stalker',
                    contentType: 'live',
                    playlistId: playlist._id,
                    playlistName: playlistDisplayLabel(
                        playlist.title || playlist.filename,
                        'Stalker'
                    ),
                    name: channel.o_name || channel.name || '',
                    logo: channel.logo,
                    stalkerId,
                    stalkerCmd: channel.cmd,
                    categoryId: kind,
                    radio: kind === 'radio' ? 'true' : undefined,
                    stalkerItem: {
                        ...this.toPlayableChannel(channel),
                        id: stalkerId,
                        favoriteContentType: kind,
                    },
                },
            ],
            { add: action === 'add' }
        );
        if (changed && action === 'add')
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
    }

    hideChannel(): void {
        const channel = this.contextMenuChannel();
        const playlistId = this.contextMenuPlaylistId;
        if (!channel || !playlistId) return;
        void this.channelVisibility.hideChannel(
            playlistId,
            stalkerChannelIdentity(channel)
        );
    }

    async openEpgMapping(): Promise<void> {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        const channelId = normalizeStalkerEntityId(channel.id);
        if (!playlistId || !channelId) {
            return;
        }

        const channelKey = buildStalkerEpgMappingKey(
            String(playlistId),
            channelId
        );
        const mappingBefore = await this.epgBridge
            .getEpgMapping(channelKey)
            .catch(() => null);

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.o_name || channel.name || channelId,
            playlistId: String(playlistId),
        })
            .afterClosed()
            .subscribe(() => {
                void this.refreshEpgAfterMappingChange(
                    channel,
                    channelKey,
                    mappingBefore?.epgChannelId ?? null
                );
            });
    }

    /**
     * Reload EPG state when the dialog actually changed the mapping —
     * covers both save and removal; a plain cancel skips the reload.
     */
    private async refreshEpgAfterMappingChange(
        channel: StalkerItvChannel,
        channelKey: string,
        epgChannelIdBefore: string | null
    ): Promise<void> {
        const mappingAfter = await this.epgBridge
            .getEpgMapping(channelKey)
            .catch(() => null);
        if ((mappingAfter?.epgChannelId ?? null) === epgChannelIdBefore) {
            return;
        }

        this.stalkerStore.clearBulkItvEpgCache();
        const selectedId = this.selectedChannelId();
        const selected = selectedId
            ? this.channels().find(
                  (item) =>
                      normalizeStalkerEntityId(item.id) ===
                      normalizeStalkerEntityId(selectedId)
              )
            : null;
        await this.loadEpgForChannel(selected ?? channel);
        // Use the unfiltered list so an active search filter cannot drop
        // the playing channel's mapping override.
        await this.stalkerStore.applyMappedItvEpg(
            this.channels().map((item) => item.id)
        );
    }

    private async loadEpgForChannel(item: StalkerItvChannel) {
        if (!this.supportsProviderEpg) {
            this.fallbackEpgPrograms.set(null);
            this.isLoadingFallbackEpg.set(false);
            this.clearEpgPreviewMaps();
            return;
        }

        const requestId = ++this.epgLoadRequestId;
        const normalizedChannelId = normalizeStalkerEntityId(item.id);
        const playlistId = this.stalkerStore.currentPlaylist()?._id ?? null;
        const shouldEnsureBulk =
            !this.stalkerStore.bulkItvEpgLoaded() ||
            this.stalkerStore.bulkItvEpgPlaylistId() !== playlistId ||
            this.stalkerStore.bulkItvEpgPeriodHours() !== 168;

        this.fallbackEpgPrograms.set(null);
        this.isLoadingFallbackEpg.set(false);

        try {
            if (shouldEnsureBulk) {
                await this.stalkerStore.ensureBulkItvEpg(168);
                if (!this.isCurrentEpgRequest(requestId, normalizedChannelId)) {
                    return;
                }
            }

            // Skip the short-EPG fallback only when the bulk guide can
            // actually answer "what's on now" — a non-empty bulk list of
            // future-only programmes still needs the fallback merged in.
            if (
                this.findCurrentProgram(
                    this.stalkerStore.selectedItvEpgPrograms()
                )
            ) {
                return;
            }

            // Resolve this channel's manual mapping before falling back: a
            // mapped channel must show the mapped XMLTV schedule only —
            // merging the portal's short EPG in could surface the portal's
            // programme, defeating the mapping the user created to replace
            // it. The store dedupes per channel id, so this is cheap.
            await this.stalkerStore.applyMappedItvEpg([item.id]);
            if (!this.isCurrentEpgRequest(requestId, normalizedChannelId)) {
                return;
            }
            if (
                this.findCurrentProgram(
                    this.stalkerStore.selectedItvEpgPrograms()
                )
            ) {
                return;
            }
            if (
                this.stalkerStore.hasItvEpgMappingOverride(normalizedChannelId)
            ) {
                return;
            }

            this.isLoadingFallbackEpg.set(true);
            const fallbackItems = await this.stalkerStore.fetchChannelEpg(
                item.id,
                shortEpgWindowSize(
                    this.epgOffsetMinutes(),
                    ACTIVE_EPG_FALLBACK_SIZE
                )
            );
            if (!this.isCurrentEpgRequest(requestId, normalizedChannelId)) {
                return;
            }

            this.fallbackEpgPrograms.set({
                channelId: normalizedChannelId,
                programs: fallbackItems.map((epgItem) =>
                    this.toProgram(epgItem, normalizedChannelId)
                ),
            });
        } catch (error) {
            this.logger.warn('Failed to load Stalker live EPG', error);
            if (this.isCurrentEpgRequest(requestId, normalizedChannelId)) {
                this.fallbackEpgPrograms.set(null);
            }
        } finally {
            if (this.isCurrentEpgRequest(requestId, normalizedChannelId)) {
                this.isLoadingFallbackEpg.set(false);
            }
        }
    }

    private clearEpgPreviewMaps() {
        this.epgPreviewPrograms = new Map();
        this.currentProgramsProgress = new Map();
    }

    private syncBulkEpgPreviews(channels: StalkerItvChannel[]): void {
        this.clearEpgPreviewMaps();

        const bulkProgramsByChannel = this.stalkerStore.bulkItvEpgByChannel();
        if (channels.length === 0) {
            // A legacy-paged category switch clears the list before the new
            // channels arrive — supersede the backlog so the disappeared
            // rows stop consuming portal request capacity.
            this.epgPreviewQueue.sync([]);
            this.cdr.markForCheck();
            return;
        }

        const channelsWithoutCurrent: string[] = [];
        for (const channel of channels) {
            const channelId = normalizeStalkerEntityId(channel.id);
            // Manually mapped channels are bulk-only: their programs in the
            // bulk record come from the uploaded XMLTV guide, and the portal
            // short EPG must not stand in for the schedule the mapping
            // deliberately replaces.
            const hasMappingOverride =
                this.stalkerStore.hasItvEpgMappingOverride(channelId);
            const currentProgram =
                this.findCurrentProgram(
                    bulkProgramsByChannel[channelId] ?? []
                ) ??
                (hasMappingOverride
                    ? null
                    : this.findCurrentProgram(
                          this.epgPreviewQueue.getCachedPrograms(channelId) ??
                              []
                      ));

            if (!currentProgram) {
                if (!hasMappingOverride) {
                    channelsWithoutCurrent.push(channelId);
                }
                continue;
            }

            this.epgPreviewPrograms.set(channelId, currentProgram);
            this.updateProgramProgress(channelId, currentProgram);
        }

        // Rows the bulk guide cannot answer (portals whose get_epg_info
        // returns only future programmes, or none at all) fall back to
        // per-channel short EPG. Deferred until the bulk request settles so
        // the queue never races the answer it is a fallback for; the effect
        // tracks bulkItvEpgLoaded, so it re-runs when that happens.
        if (this.stalkerStore.bulkItvEpgLoaded()) {
            this.epgPreviewQueue.sync(channelsWithoutCurrent);
        }

        this.cdr.markForCheck();
    }

    private applyFallbackPreviewPrograms(
        channelId: string,
        programs: EpgProgram[]
    ): void {
        if (this.isRadioMode() || !this.supportsProviderEpg) {
            return;
        }

        // Revalidate ownership: the fetch was enqueued before mapping
        // resolution (or a bulk refresh) could finish, and an owner installed
        // in the meantime must not be overwritten by a late portal response.
        if (
            this.stalkerStore.hasItvEpgMappingOverride(channelId) ||
            this.findCurrentProgram(
                this.stalkerStore.bulkItvEpgByChannel()[channelId] ?? []
            )
        ) {
            return;
        }

        const currentProgram = this.findCurrentProgram(programs);
        if (!currentProgram) {
            return;
        }

        this.epgPreviewPrograms = new Map(this.epgPreviewPrograms);
        this.currentProgramsProgress = new Map(this.currentProgramsProgress);
        this.epgPreviewPrograms.set(channelId, currentProgram);
        this.updateProgramProgress(channelId, currentProgram);
        this.cdr.markForCheck();
    }

    private updateProgramProgress(
        channelId: string | number,
        program: EpgProgram
    ): void {
        const startMs = this.getProgramTimestampMs(
            program.start,
            program.startTimestamp
        );
        const stopMs = this.getProgramTimestampMs(
            program.stop,
            program.stopTimestamp
        );
        const nowMs = epgProviderClockMs(Date.now(), this.epgOffsetMinutes());

        if (
            startMs !== null &&
            stopMs !== null &&
            Number.isFinite(startMs) &&
            Number.isFinite(stopMs) &&
            nowMs >= startMs &&
            nowMs <= stopMs &&
            stopMs > startMs
        ) {
            this.currentProgramsProgress.set(
                channelId,
                ((nowMs - startMs) / (stopMs - startMs)) * 100
            );
            return;
        }

        this.currentProgramsProgress.delete(channelId);
    }

    private toPlayableChannel(item: StalkerItvChannel): StalkerPlayableChannel {
        const { is_series, ...rest } = item;
        return is_series == null ? rest : { ...rest, is_series };
    }

    private setupScrollListener() {
        this.removeScrollListener();

        const containers = this.scrollContainers()
            .map((ref) => ref.nativeElement as HTMLElement | undefined)
            .filter((element): element is HTMLElement => !!element);
        if (containers.length === 0) return;

        const cleanups = containers.map((container) => {
            const isNearEnd = () => {
                const { scrollTop, scrollHeight, clientHeight } = container;
                const scrollThreshold = 150;
                return (
                    scrollHeight - scrollTop - clientHeight <= scrollThreshold
                );
            };
            const onScroll = () => {
                this.scheduleEpgPreviewRefresh();
                this.driveStampedList(container, isNearEnd());
            };

            container.addEventListener('scroll', onScroll, {
                passive: true,
            });
            // The panel retains its view while closed. Reopening may be the
            // only event capable of resuming an empty, non-scrollable query.
            const panel = container.closest('.fullscreen-channel-panel');
            const visibilityObserver = panel
                ? new MutationObserver(() => this.checkIfNeedsMoreContent())
                : null;
            if (panel) {
                visibilityObserver?.observe(panel, {
                    attributes: true,
                    attributeFilter: ['inert'],
                });
            }
            return () => {
                container.removeEventListener('scroll', onScroll);
                visibilityObserver?.disconnect();
            };
        });
        this.scrollListener = () => cleanups.forEach((cleanup) => cleanup());
    }

    /**
     * A stamped list that does not overflow can never scroll, so it is
     * driven as if scrolled to its end: the sidebar fills a tall viewport
     * this way, and the fullscreen panel's copy keeps paging a paged portal
     * while its search matches do not fill it — an empty or short result
     * says nothing about the pages never fetched.
     */
    private checkIfNeedsMoreContent() {
        const sidebarSearchActive = this.searchTerm() !== '';
        for (const ref of this.scrollContainers()) {
            const container = ref.nativeElement as HTMLElement | undefined;
            if (!container) continue;
            const isPanelContainer =
                container.closest('.fullscreen-channel-list') !== null;
            if (
                !shouldAutoFillStampedList(
                    isPanelContainer,
                    sidebarSearchActive,
                    !this.isRadioMode()
                )
            ) {
                continue;
            }
            const { scrollHeight, clientHeight } = container;
            this.driveStampedList(container, scrollHeight <= clientHeight);
        }
    }

    /**
     * One stamped list reached (or cannot reach) its end. The fullscreen
     * panel's copy, while searching with its own term, scrolls through its
     * own windowed matches, not the sidebar's rows: it grows that window
     * first and only pages the portal once the window covers every loaded
     * match. Cached categories (and All Items) already expose their complete
     * source and never request provider pages from the panel.
     */
    private driveStampedList(container: HTMLElement, nearEnd: boolean) {
        // A closed panel stays mounted to preserve search and scroll, but
        // must not grow its window or request pages until it is reopened.
        if (container.closest('[inert]')) return;
        const isPanelContainer =
            container.closest('.fullscreen-channel-list') !== null;
        const isPanelSearch =
            isPanelContainer && this.panelSearch.activeTerm() !== '';
        const action = resolvePanelSearchScroll({
            isPanelSearch,
            isNearEnd: nearEnd,
            panelHasMore: this.panelSearch.hasMore(),
        });
        if (action === 'idle') return;
        if (action === 'grow-window') {
            this.panelSearch.loadMore();
            return;
        }
        if (isPanelSearch) {
            if (!this.panelUsesCachedRows()) this.loadNextChannelPage();
            return;
        }
        if (isPanelContainer && !isPanelSearch) {
            // The blank panel shows the category, not the sidebar's filtered
            // rows, so its continuation is judged against the category too.
            this.loadMoreForPanel();
            return;
        }
        if (this.isLoadingMore() || !this.hasMoreItems()) return;
        this.loadMore();
    }

    private removeScrollListener() {
        if (this.scrollListener) {
            this.scrollListener();
            this.scrollListener = null;
        }
    }

    /**
     * The preview queue caps each sync's backlog so request count tracks
     * user engagement, not render size — scrolling therefore re-syncs to
     * fetch the next rows the user is moving toward. Throttled; a fully
     * cached list makes the re-sync a no-op.
     */
    protected scheduleEpgPreviewRefresh(): void {
        if (this.epgPreviewRefreshTimer !== null) {
            return;
        }
        this.epgPreviewRefreshTimer = setTimeout(() => {
            this.epgPreviewRefreshTimer = null;
            if (this.isRadioMode() || !this.supportsProviderEpg) {
                return;
            }
            this.syncBulkEpgPreviews(this.epgPreviewChannels());
        }, 300);
    }

    private toProgram(item: EpgItem, channelId: string | number): EpgProgram {
        return {
            start: item.start,
            stop: item.stop || item.end,
            channel: String(channelId),
            title: item.title,
            desc: item.description || null,
            category: null,
            startTimestamp: this.toTimestamp(item.start_timestamp, item.start),
            stopTimestamp: this.toTimestamp(
                item.stop_timestamp,
                item.stop || item.end
            ),
        };
    }

    private toLiveEpgPanelSummary(
        program: EpgProgram | null | undefined
    ): LiveEpgPanelSummary | null {
        if (!program) {
            return null;
        }

        return {
            title: program.title,
            start: program.start,
            stop: program.stop,
        };
    }

    private toTimestamp(
        rawTimestamp: string | number | null | undefined,
        rawDate: string
    ): number | null {
        const timestamp = Number.parseInt(String(rawTimestamp ?? ''), 10);
        if (Number.isFinite(timestamp) && timestamp > 0) {
            return timestamp;
        }

        const parsedDate = Date.parse(rawDate);
        return Number.isFinite(parsedDate)
            ? Math.floor(parsedDate / 1000)
            : null;
    }

    private findCurrentProgram(programs: EpgProgram[]): EpgProgram | null {
        // Raw programme times vs. now in the provider's EPG clock
        // (`epg-display-offset.util.ts`, clock form); reading the setting
        // here also re-runs every computed/effect that picks previews.
        const now = epgProviderClockMs(Date.now(), this.epgOffsetMinutes());
        return (
            programs.find((program) => {
                const start = this.getProgramTimestampMs(
                    program.start,
                    program.startTimestamp
                );
                const stop = this.getProgramTimestampMs(
                    program.stop,
                    program.stopTimestamp
                );
                return (
                    start !== null &&
                    stop !== null &&
                    now >= start &&
                    now < stop
                );
            }) ?? null
        );
    }

    private getProgramTimestampMs(
        rawDate: string,
        rawTimestamp?: number | null
    ): number | null {
        if (Number.isFinite(rawTimestamp) && Number(rawTimestamp) > 0) {
            return Number(rawTimestamp) * 1000;
        }

        const parsedDate = Date.parse(rawDate);
        return Number.isFinite(parsedDate) ? parsedDate : null;
    }

    private isCurrentEpgRequest(
        requestId: number,
        normalizedChannelId: string
    ): boolean {
        return (
            requestId === this.epgLoadRequestId &&
            this.selectedChannelId() === normalizedChannelId
        );
    }

    private get remoteControlBridge(): Window['electron'] | undefined {
        return this.runtime.supportsRemoteControl ? window.electron : undefined;
    }

    private handleRemoteChannelChange(
        direction: 'up' | 'down',
        steps?: number
    ): void {
        this.handleAdjacentChannelChange(direction, steps);
    }

    private handleAdjacentChannelChange(
        direction: 'up' | 'down',
        steps?: number
    ): void {
        this.navigation.adjacent(direction, steps);
    }

    private handleRemoteControlCommand(command: {
        type:
            | 'channel-select-number'
            | 'volume-up'
            | 'volume-down'
            | 'volume-toggle-mute';
        number?: number;
    }): void {
        if (command.type === 'channel-select-number')
            this.navigation.selectNumber(command.number);
    }

    private navigationRows(term?: Signal<string>): StalkerItvChannel[] {
        if (!term)
            return this.showItvAllItems()
                ? this.itvFullChannelList().filter((item) =>
                      matchesStalkerChannelTerm(item, this.searchTerm())
                  )
                : this.filteredChannels();
        const query = foldSearchText(term().trim());
        return query
            ? this.searchableChannels().filter((item) =>
                  matchesStalkerChannelTerm(item, query)
              )
            : this.panelIdleSource();
    }

    private revealPlayingRow(id: string): boolean {
        this.ensureChannelWithinRenderWindow(id);
        this.cdr.detectChanges();
        const pane = this.scrollContainers().find(
            (container) => container.nativeElement.id === 'live-channels'
        )?.nativeElement as HTMLElement | undefined;
        const row =
            pane &&
            Array.from(
                pane.querySelectorAll<HTMLElement>('[data-channel-id]')
            ).find((element) => element.dataset['channelId'] === id);
        if (!row || !pane) return false;
        row.scrollIntoView({ block: 'nearest' });
        pane.focus({ preventScroll: true });
        return true;
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        void launch;
    }
}
