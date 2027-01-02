import { StandbyPanelComponent } from '@iptvnator/ui/state';
import { createXtreamPanelTimeline, lazyInject } from './xtream-panel-timeline';
import {
    activateXtreamArchiveAction,
    getProgramTimestampSeconds,
    supportsXtreamArchive,
    xtreamArchiveDays,
} from './xtream-live-archive-actions';
import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    TemplateRef,
    computed,
    effect,
    untracked,
    forwardRef,
    inject,
    OnDestroy,
    OnInit,
    signal,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelListItemComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
    ResizableDirective,
} from '@iptvnator/ui/components';
import {
    GridListComponent,
    InfiniteScrollDirective,
    ChannelListHiddenStateComponent,
    createLiveEpgPanelState,
} from '@iptvnator/portal/shared/ui';
import {
    createLivePanelsController,
    PORTAL_PLAYER,
    getAdjacentChannelItem,
    getChannelZapDirection,
    getChannelItemByNumber,
    queryParamSignal,
    isLiveSidebarShortcut,
    connectRemoteControl,
} from '@iptvnator/portal/shared/util';
import {
    EpgQueueService,
    XTREAM_DATA_SOURCE,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    findCurrentEpgItem,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access/store';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideComponent,
    EpgGuideNowPlayingComponent,
    EpgArchiveCopyService,
    EpgPanelTimelineComponent,
    EpgProgramActivationEvent,
    LiveEpgPanelComponent,
} from '@iptvnator/ui/epg';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
    buildCatchupTimelineSegments,
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
    type FullscreenChannelPanelHost,
    type PlaybackFallbackRequest,
    PLAYBACK_SOURCE_SEARCH,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    playlistDisplayLabel,
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
    toRecordingProgramSnapshot,
    VideoPlayer,
    recordingStopPrograms,
    getNameSortModeLabelKey,
    NameSortMode,
    persistNameSortMode,
    restoreNameSortMode,
} from '@iptvnator/shared/interfaces';
import {
    PortalChannelsListComponent,
    type XtreamChannelListItem,
} from '../portal-channels-list/portal-channels-list.component';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
    EpgPreferencesService,
    DatabaseService,
    ParentalLockService,
    RuntimeCapabilitiesService,
    SettingsStore,
    SourceActivityService,
} from '@iptvnator/services';
import { ProviderCatchUpService } from '@iptvnator/services/provider-catch-up';
import { RecordingsService } from '@iptvnator/services/recordings';
import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { injectXtreamRecentHistory } from '../xtream-recent-history';

import {
    replaceXtreamQueuedCopy,
    sameXtreamChannelCopy,
    XtreamLiveChannelNavigationService,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';
import { RecentlyAddedLiveEpg } from '../recently-added/recently-added-live-epg';
import { VisibleCardsDirective } from './visible-cards.directive';
import { XtreamLiveRootOverview } from './xtream-live-root-overview.service';

import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveGuideService } from './xtream-live-guide.service';
import {
    isXtreamLiveCategoryWithheld,
    sameXtreamLiveOwner,
    type XtreamLiveOwner,
} from './xtream-external-live-sessions.service';
import { XtreamGuideExternalPlayback } from './xtream-guide-external-playback.service';
import { scheduleKey } from './xtream-guide-schedules';
import { retainXtreamPlayingSchedule } from './xtream-guide-now-playing';
import { XtreamLiveBackup } from './xtream-live-backup';
import { XtreamStreamPassports } from './xtream-stream-passports';
import { XtreamLiveSourcesComponent } from './xtream-live-sources.component';
import { XtreamTuneRequests } from './xtream-tune-requests.service';
import { readRefreshedLivePlayback } from './xtream-refreshed-live-playback';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import { EpgRefreshCoordinator } from '../portal-channels-list/epg-refresh-coordinator.service';

const LIVE_CHANNEL_SORT_STORAGE_KEY = 'xtream-live-channel-sort-mode';

interface LiveTune {
    item: XtreamLiveChannelItem | null;
    categoryId: number | null | 'unknown';
    revision: number;
}

@Component({
    selector: 'app-live-stream-layout',
    templateUrl: './live-stream-layout.component.html',
    styleUrls: ['./live-stream-layout.component.scss'],
    host: { '(document:fullscreenchange)': 'guide.closeOnFullscreen()' },
    providers: [
        XtreamEpgGuideSourceService,
        XtreamLiveGuideService,
        XtreamGuideExternalPlayback,
        XtreamTuneRequests,
        XtreamStreamPassports,
        XtreamLiveBackup,
        { provide: PLAYBACK_SOURCE_SEARCH, useExisting: XtreamLiveBackup },
        { provide: EPG_GUIDE_SOURCE, useExisting: XtreamEpgGuideSourceService },
        LiveStreamAutoOpenStateService,
        XtreamLiveChannelNavigationService,
        RecentlyAddedLiveEpg,
        XtreamLiveRootOverview,
        // The fullscreen channel panel inside the player renders this
        // category's channel list (see the `fullscreenChannelPanel` template).
        {
            provide: FULLSCREEN_CHANNEL_PANEL,
            useExisting: forwardRef(() => LiveStreamLayoutComponent),
        },
    ],
    imports: [
        XtreamLiveSourcesComponent,
        EpgGuideComponent,
        EpgGuideNowPlayingComponent,
        EpgPanelTimelineComponent,
        LiveEpgPanelComponent,
        MatButtonModule,
        MatIcon,
        MatMenuModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        NgTemplateOutlet,
        GridListComponent,
        InfiniteScrollDirective,
        ChannelListItemComponent,
        MatButtonToggleModule,
        VisibleCardsDirective,
        PortalChannelsListComponent,
        ChannelListHiddenStateComponent,
        StandbyPanelComponent,
        ResizableDirective,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveStreamLayoutComponent
    implements OnInit, OnDestroy, FullscreenChannelPanelHost
{
    private readonly destroyRef = inject(DestroyRef);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    readonly guide = inject(XtreamLiveGuideService);
    private readonly guideSource = inject(XtreamEpgGuideSourceService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    readonly archiveContextKey = computed(() =>
        JSON.stringify([
            this.xtreamStore.currentPlaylist()?.id,
            this.xtreamStore.currentPlaylist()?.serverUrl,
            this.selectedLiveItem()?.xtream_id,
        ])
    );
    private readonly archiveDownloads = inject(EpgArchiveDownloadService);
    readonly archiveDownloadsAvailable = computed(
        () => this.runtime.supportsDownloads && this.archivePlaybackAvailable()
    );
    private readonly archiveCopy = inject(EpgArchiveCopyService);
    private readonly xtreamUrlService = inject(XtreamUrlService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly providerCatchUp = inject(ProviderCatchUpService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly databaseService = inject(DatabaseService);
    private readonly sourceActivity = inject(SourceActivityService);
    private readonly liveAutoOpenState = inject(LiveStreamAutoOpenStateService);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });

    readonly categories = this.xtreamStore.getCategoriesBySelectedType;
    readonly categoryItemCounts = this.xtreamStore.getCategoryItemCounts;
    readonly epgItems = this.xtreamStore.epgItems;
    /**
     * The programme on air, re-selected on the 30 s tick: the store's
     * `currentEpgItem` caches its Date.now() verdict until epgItems changes,
     * so the panel summary and remote status would keep a finished show.
     */
    readonly currentEpgItem = computed(() =>
        findCurrentEpgItem(
            this.epgItems(),
            epgProviderClockMs(this.currentTimeMs(), this.epgOffsetMinutes())
        )
    );
    readonly isSelectedTypeContentLoading =
        this.xtreamStore.selectedTypeContentLoading;
    readonly isLoadingEpg = this.xtreamStore.isLoadingEpg;
    readonly selectedCategoryId = this.xtreamStore.selectedCategoryId;
    readonly channelNavigation = inject(XtreamLiveChannelNavigationService);
    readonly liveChannelSortMode = this.channelNavigation.sortMode;

    private readonly fullscreenChannelPanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenChannelPanel');
    /** FULLSCREEN_CHANNEL_PANEL: the current category's list, unless opted out. */
    readonly panelTemplate = computed(() =>
        this.settingsStore.fullscreenChannelPanel?.() === false
            ? null
            : (this.fullscreenChannelPanelTemplate() ?? null)
    );
    readonly panelTitle = computed(
        () => this.selectedCategoryInfo()?.name ?? ''
    );
    /**
     * The sidebar's rows, handed to the panel's list instance as an override
     * so that instance never re-applies the route category on init.
     */
    readonly fullscreenPanelChannels = computed(
        () =>
            this.xtreamStore.selectItemsFromSelectedCategory() as XtreamChannelListItem[]
    );
    readonly isElectron = this.runtime.isElectron;
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    readonly workspaceSearchTerm = queryParamSignal(this.route, 'q', (value) =>
        (value ?? '').trim()
    );
    readonly showLiveChannelSidebar = computed(
        () =>
            !!this.selectedCategoryId() ||
            !!this.workspaceSearchTerm() ||
            !!this.activeStreamUrl()
    );
    private readonly pendingAutoOpenLiveItemId =
        this.liveAutoOpenState.pendingItemId;
    readonly selectedLiveItem = computed<XtreamLiveChannelItem | null>(() => {
        if (this.xtreamStore.selectedContentType() !== 'live') {
            return null;
        }

        const selectedItem = this.xtreamStore.selectedItem();
        if (!selectedItem || typeof selectedItem !== 'object') {
            return null;
        }

        const item = selectedItem as XtreamLiveChannelItem;
        return item.xtream_id ? item : null;
    });
    private readonly fullscreenTimelineTemplate =
        viewChild<TemplateRef<FullscreenChannelPanelContext>>(
            'fullscreenTimeline'
        );
    private readonly epgRefreshCoordinator = lazyInject(EpgRefreshCoordinator);
    readonly panelTimeline = createXtreamPanelTimeline({
        items: this.fullscreenPanelChannels,
        sortMode: this.liveChannelSortMode,
        activeItem: this.selectedLiveItem,
        stripCountryPrefix: computed(() =>
            this.settingsStore.stripCountryPrefix?.()
        ),
        playlist: this.xtreamStore.currentPlaylist,
        offsetMinutes: () => this.epgOffsetMinutes(),
        supportsCatchUp: this.providerCatchUp.enabled(),
        queue: lazyInject(EpgQueueService),
        joinRefresh: (participant) =>
            this.epgRefreshCoordinator().register(participant),
        tune: (item, displayed) => this.playLive(item, undefined, displayed),
        playArchive: (program, item, displayed) =>
            void this.playCatchup(program, item, displayed),
    });
    /** FULLSCREEN_CHANNEL_PANEL: the category as a short-EPG timeline. */
    readonly timelineTemplate = computed(() =>
        this.panelTemplate() && this.supportsProviderEpg
            ? (this.fullscreenTimelineTemplate() ?? null)
            : null
    );
    readonly controlledEpgPrograms = computed<EpgProgram[]>(() =>
        this.epgItems().map(toSharedEpgProgram)
    );
    private readonly recordingsService = inject(RecordingsService);
    /** Channel/EPG snapshot for the embedded-MPV recording tracker. */
    readonly recordingMetadata = computed<RecordingStartMetadata | null>(() => {
        const item = this.selectedLiveItem();
        if (!item) {
            return null;
        }
        const playlist = this.xtreamStore.currentPlaylist();
        // Ticking, so a recording started after an EPG boundary does not
        // snapshot the previous show.
        const program = this.currentEpgItem();
        return {
            channelName: item.title?.trim() || item.name?.trim() || 'Live TV',
            channelLogoUrl:
                item.poster_url?.trim() ||
                item.stream_icon?.trim() ||
                undefined,
            playlistId: playlist?.id,
            playlistName:
                playlistDisplayLabel(playlist?.name ?? playlist?.title) ||
                undefined,
            sourceType: 'xtream',
            epgChannelId: playlist
                ? buildXtreamEpgMappingKey(playlist.id, item.xtream_id)
                : undefined,
            currentProgram: program
                ? toRecordingProgramSnapshot({
                      title: program.title,
                      description: program.description,
                      start: program.start,
                      stop: program.stop ?? program.end,
                  })
                : undefined,
        };
    });

    /** Stop enrichment: programs overlapping the recorded window. */
    onRecordingStopped(event: RecordingStoppedEvent): void {
        const programs = recordingStopPrograms(
            event,
            this.recordingMetadata(),
            this.controlledEpgPrograms(),
            this.epgOffsetMinutes()
        );
        if (programs.length === 0) {
            return;
        }
        void this.recordingsService.updatePrograms(event.targetPath, programs);
    }
    private readonly currentTimeMs = signal(Date.now());
    private readonly panelCatchupProgram = signal<EpgProgram | null>(null);
    readonly activeCatchupProgram = computed(() =>
        this.activePlayback() ? this.panelCatchupProgram() : null
    );
    /** The archive window's programmes as seek-bar segments; null live. */
    readonly catchupTimelineSegments = computed(() =>
        buildCatchupTimelineSegments(
            this.controlledEpgPrograms(),
            this.activeCatchupProgram()
        )
    );
    readonly controlledArchiveDays = computed(() =>
        xtreamArchiveDays(this.selectedLiveItem())
    );
    readonly archivePlaybackAvailable = computed(
        () =>
            this.providerCatchUp.enabled() &&
            supportsXtreamArchive(this.selectedLiveItem())
    );
    readonly archiveNoticeKey = computed(() =>
        this.providerCatchUp.archiveNoticeKey(
            supportsXtreamArchive(this.selectedLiveItem())
        )
    );
    readonly hasPastPrograms = computed(() => {
        const now = this.currentTimeMs();
        return this.controlledEpgPrograms().some((program) => {
            const stop = this.getProgramTimestampMilliseconds(
                program.stop,
                program.stopTimestamp
            );
            return stop !== null && stop < now;
        });
    });
    readonly showArchiveUnavailableNotice = computed(
        () =>
            this.controlledEpgPrograms().length > 0 &&
            this.hasPastPrograms() &&
            !this.archivePlaybackAvailable()
    );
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
    // The way back from the all-items view, which has no channels header.
    private readonly allItemsShowButton = viewChild('allItemsShowButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly restoreButton = viewChild('restoreButton', {
        read: ElementRef<HTMLElement>,
    });
    // Nested panel levels, category dropdown bridge and focus handoff; the
    // template binds to it directly.
    readonly livePanels = createLivePanelsController({
        surface: 'portal',
        showCategoriesButton: computed(
            () => this.showCategoriesButton() ?? this.allItemsShowButton()
        ),
        categoryDropdownButton: this.categoryDropdownButton,
        restoreButton: this.restoreButton,
    });
    readonly isSidebarCollapsed = this.livePanels.isSidebarCollapsed;
    readonly liveEpgPanelSummary = computed(() =>
        this.toLiveEpgPanelSummary(
            this.activeCatchupProgram() ?? this.currentEpgItem()
        )
    );
    readonly liveEpgPanelSummaryLabelKey = computed(() =>
        this.activeCatchupProgram()
            ? 'EPG.ARCHIVE_PLAYBACK'
            : 'EPG.CURRENT_PROGRAM'
    );
    readonly showReturnToLive = computed(
        () =>
            this.activeCatchupProgram() !== null || !!this.archiveReturnSource()
    );
    readonly liveChannelSortLabelKey = computed(() =>
        getNameSortModeLabelKey(this.liveChannelSortMode())
    );
    readonly liveRootItems = computed(
        () =>
            this.xtreamStore.getPaginatedContent() as unknown as Record<
                string,
                unknown
            >[]
    );
    readonly rootOverview = inject(XtreamLiveRootOverview);
    readonly liveRootChannels = computed(() =>
        this.rootOverview.withPrograms(this.liveRootItems())
    );
    readonly liveRootItemCount = computed(
        () => this.xtreamStore.selectItemsFromSelectedCategory().length
    );
    readonly liveRootHasMore = this.xtreamStore.hasMoreContent;

    readonly selectedCategoryInfo = computed(() => {
        const categoryId = this.selectedCategoryId();
        if (!categoryId) return null;

        const categories = this.categories();
        // Provider categories carry string ids ("101") while the selection
        // is numeric; a strict comparison missed every one and the header
        // fell back to "Channels", which the category dropdown cannot afford.
        const category = categories?.find(
            (c) => String(c.category_id ?? c.id) === String(categoryId)
        );
        const count = this.categoryItemCounts()?.get(categoryId) ?? 0;

        // A null name falls back to a translated label in the template.
        return {
            name: category?.category_name ?? category?.name ?? null,
            count,
        };
    });

    /** Count badge of the channels header; "All Items" has no category entry. */
    readonly sidebarItemCount = computed(
        () => this.selectedCategoryInfo()?.count ?? this.liveRootItemCount()
    );
    /** Rows the sidebar list shows now; null until it has reported. */
    readonly listedChannelCount = signal<number | null>(null);
    /** A search narrows the list: the header says "3 of 40". */
    readonly listedCountDiffers = computed(() => {
        const listed = this.listedChannelCount();
        return (
            !!this.workspaceSearchTerm() &&
            listed !== null &&
            listed !== this.sidebarItemCount()
        );
    });
    /** The search matched nothing here, so there is no channel to select. */
    readonly searchMatchedNothing = computed(
        () =>
            !!this.workspaceSearchTerm() &&
            this.listedChannelCount() === 0 &&
            !this.isSelectedTypeContentLoading()
    );

    /** Drops the header search (`q`); the shell's box follows the URL. */
    clearSearch(): void {
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { q: null },
            queryParamsHandling: 'merge',
        });
    }

    private disconnectRemoteControl?: () => void;
    private readonly tuneRequests = inject(XtreamTuneRequests);
    private readonly inlinePlayer =
        viewChild<WebPlayerViewComponent>('inlinePlayer');
    private readonly activeOwner = signal<XtreamLiveOwner | undefined>(
        undefined
    );
    private archivePreview?: {
        item: XtreamLiveChannelItem;
        queue: readonly XtreamLiveChannelItem[];
    };

    readonly usesEmbeddedPlayer = computed(() =>
        this.portalPlayer.isEmbeddedPlayer()
    );
    private readonly panelPlayback = signal<ResolvedPortalPlayback | null>(
        null
    );
    private readonly ownPlayback = computed(() => {
        const owner = this.activeOwner();
        const current = this.externalGuide.owner();
        return owner === current || sameXtreamLiveOwner(owner, current)
            ? this.panelPlayback()
            : null;
    });
    /** The channel's own stream, or the copy chosen in the backup lab. */
    readonly liveBackup = inject(XtreamLiveBackup);
    readonly activePlayback = this.liveBackup.connect(this.ownPlayback);
    private readonly activeLiveItemId = signal<number | null>(null);
    private readonly activeGuideItem = signal<XtreamLiveChannelItem | null>(
        null
    );
    /**
     * Provider category id of the playing channel, for the parental lock.
     * `null`: nothing playing (or no category); `'unknown'`: Electron has
     * not resolved it yet (or cannot) — a relock then stops the channel.
     */
    private activeLiveProviderCategoryId: number | null | 'unknown' = null;
    /** Bumped per resolution so a slow hidden-category lookup cannot land on a later playback. */
    private liveCategoryLookupGeneration = 0;
    readonly playbackSessionKey = computed(() => {
        const sourceId = this.activeOwner()?.playlistId;
        const contentId = this.activePlayback()
            ? this.activeLiveItemId()
            : null;
        return sourceId && contentId
            ? createPlaybackSessionKey({ kind: 'live', sourceId, contentId })
            : '';
    });
    readonly activeStreamUrl = computed(
        () => this.activePlayback()?.streamUrl ?? ''
    );
    private readonly externalGuide = inject(XtreamGuideExternalPlayback);
    private readonly archiveReturnSource = computed(() => {
        if (this.usesEmbeddedPlayer()) return undefined;
        const opened = this.externalGuide.unverifiedPlayback()?.source;
        if (opened?.archive) return opened;
        const confirmed = this.externalGuide.confirmed();
        return confirmed?.archive ? confirmed.lockSource : undefined;
    });
    private readonly socketlessRemoteSource = computed(() => {
        const playback = this.externalGuide.unverifiedPlayback();
        return playback?.session.player === 'mpv' &&
            playback.session.mediaObservationUnavailable &&
            !this.externalGuide.confirmed()
            ? playback.source
            : undefined;
    });
    private readonly unverifiedRemoteSource = computed(() => {
        const playback = this.externalGuide.unverifiedPlayback();
        return playback && !this.externalGuide.confirmed()
            ? playback.source
            : undefined;
    });
    private readonly usesSelectionForRemote = computed(
        () =>
            this.usesEmbeddedPlayer() ||
            !this.externalGuide.hasSessionUpdates ||
            (this.settingsStore.player?.() === VideoPlayer.MPV &&
                /(?:^|[\\/])iina(?:-cli)?$/i.test(
                    this.settingsStore.mpvPlayerPath?.()?.trim() ?? ''
                ))
    );
    private readonly remoteLiveItem = computed(() =>
        this.usesSelectionForRemote()
            ? this.selectedLiveItem()
            : (this.externalGuide.confirmed()?.item ??
              this.socketlessRemoteSource()?.channel ??
              null)
    );
    private readonly remoteAnchor = computed(() => {
        if (this.usesSelectionForRemote()) return null;
        const item = (
            this.unverifiedRemoteSource() ??
            this.externalGuide.stoppedTuningSource()
        )?.channel;
        return item &&
            this.channelNavigation
                .remoteChannels()
                .some((channel) => sameXtreamChannelCopy(channel, item))
            ? item
            : null;
    });
    private readonly guideChannel = computed(() =>
        this.usesEmbeddedPlayer()
            ? this.activePlayback()
                ? this.activeGuideItem()
                : null
            : (this.externalGuide.confirmed()?.item ?? null)
    );
    private readonly guideArchiveProgram = computed(() =>
        this.usesEmbeddedPlayer()
            ? this.activeCatchupProgram()
            : (this.externalGuide.confirmed()?.archive ?? null)
    );
    readonly guideNowPlayingChannel = computed(
        () =>
            (this.usesEmbeddedPlayer()
                ? this.activePlayback()?.title
                : this.externalGuide.confirmed()?.session.title) ?? ''
    );
    private readonly playingSchedule = retainXtreamPlayingSchedule(() => {
        const playing = this.guideChannel();
        const refreshed = this.guideSource.playingItem();
        const matches =
            playing && refreshed && sameXtreamChannelCopy(playing, refreshed);
        const copy = matches ? refreshed : playing;
        const selected = this.selectedLiveItem();
        return {
            owner: this.externalGuide.owner(),
            key: copy ? `${copy.category_id}:${scheduleKey(copy)}` : undefined,
            revision: this.guideSource.revision(),
            guide: matches
                ? (this.guideSource.playingScheduleItems() ?? undefined)
                : undefined,
            panel:
                copy &&
                selected &&
                sameXtreamChannelCopy(copy, selected) &&
                scheduleKey(copy) === scheduleKey(selected) &&
                !this.isLoadingEpg()
                    ? this.epgItems()
                    : undefined,
        };
    });
    readonly guideNowPlayingProgram = computed(() => {
        const archive = this.guideArchiveProgram();
        if (archive) return archive;
        const now = epgProviderClockMs(
            this.currentTimeMs(),
            this.epgOffsetMinutes()
        );
        const program = findCurrentEpgItem(this.playingSchedule(), now);
        return program ? toSharedEpgProgram(program) : null;
    });

    private readonly guidePlaying = computed(() =>
        this.usesEmbeddedPlayer()
            ? !!this.activeStreamUrl()
            : !!this.externalGuide.confirmed() ||
              !!this.externalGuide.unverifiedPlayback() ||
              this.externalGuide.launching() ||
              !!this.externalGuide.stoppedTuningSource()
    );
    private readonly guideCanTune = computed(
        () =>
            this.usesEmbeddedPlayer() ||
            (this.externalGuide.hasSessionUpdates &&
                typeof window.electron?.closeExternalPlayerSession ===
                    'function')
    );

    constructor() {
        this.externalGuide.bind({
            enabled: () => !this.usesEmbeddedPlayer(),
            cancelPendingRequest: () => this.tuneRequests.invalidate(),
            dispatchGuard: () => this.tuneRequests.dispatchGuard(),
            current: this.activePlayback,
            currentItem: this.activeGuideItem,
            select: (item) => this.selectGuideLiveItem(item),
            capture: (item, queue) =>
                this.channelNavigation.capture(item, queue, 'replace'),
            restore: ({ item, archive, playback, lockSource }) => {
                this.activeOwner.set(lockSource);
                this.panelPlayback.set(playback);
                this.activeLiveItemId.set(item.xtream_id);
                this.panelCatchupProgram.set(archive);
                this.selectGuideLiveItem(item, lockSource.categoryId);
            },
        });
        effect(() => {
            if (this.usesEmbeddedPlayer()) return;
            const source =
                this.socketlessRemoteSource() ??
                this.unverifiedRemoteSource() ??
                (!this.externalGuide.confirmed()
                    ? (this.externalGuide.stoppedTuningSource() ??
                      this.externalGuide.remoteTuningSource())
                    : undefined);
            if (!source?.channel) return;
            const { channel, queue } = source;
            untracked(() =>
                this.channelNavigation.capture(
                    channel,
                    queue ?? [channel],
                    'replace'
                )
            );
        });
        this.guide.bind(this.guidePlaying, this.guideCanTune);
        this.tuneRequests.bindGuide(this.guideSource, {
            usesInlinePlayer: this.usesEmbeddedPlayer,
            playingLiveChannel: () =>
                this.guideArchiveProgram() ? null : this.guideChannel(),
            category: (item) => this.readLiveProviderCategoryId(item),
            selectInlineCopy: (item) => {
                this.selectGuideLiveItem(item);
                this.channelNavigation.replacePlayingCopy(item);
            },
            clearPreview: () => {
                this.archivePreview = undefined;
            },
            confirmInline: (onConfirmed) => {
                this.retryInlinePlayback();
                this.confirmInlinePlayback(onConfirmed);
            },
            tune: (item, channels, onConfirmed) =>
                this.playLive(item, true, channels, false, onConfirmed),
            playArchive: (program, item, channels) => {
                void this.playCatchup(program, item, channels);
            },
        });
        effect(() =>
            this.guideSource.setPlayback(
                this.guideChannel(),
                this.guideArchiveProgram() === null
            )
        );
        effect(() => {
            const items = this.guideSource.activePlayingScheduleItems();
            if (!items) return;
            const playing = this.guideSource.playingItem();
            const selected = this.selectedLiveItem();
            if (playing && selected && sameXtreamChannelCopy(playing, selected))
                untracked(() => {
                    if (playing.epg_channel_id !== selected.epg_channel_id)
                        this.xtreamStore.setSelectedItem({
                            ...selected,
                            epg_channel_id: playing.epg_channel_id,
                        });
                    this.xtreamStore.setGuideSchedule(items);
                });
        });

        effect(() => {
            const owner = this.activeOwner();
            const current = this.externalGuide.owner();
            if (owner && !sameXtreamLiveOwner(owner, current)) {
                this.tuneRequests.invalidate();
                this.activeOwner.set(undefined);
                this.archivePreview = undefined;
                this.externalGuide.reset();
                this.panelPlayback.set(null);
                this.activeLiveItemId.set(null);
                this.activeGuideItem.set(null);
                this.panelCatchupProgram.set(null);
                this.activeLiveProviderCategoryId = null;
                untracked(() => {
                    this.guide.close();
                    if (!this.usesEmbeddedPlayer())
                        this.externalGuide.restoreConfirmedPanel();
                });
            }
        });
        // A relock (idle timer, Lock now) must stop a channel playing from a
        // now-withheld category: the player is gated on `activePlayback`,
        // not on the store selection the enforcement service clears — and
        // that selection is also dropped by an ordinary category switch,
        // which must keep the channel playing.
        effect(() => {
            this.parentalLock.version();
            untracked(() => this.enforceActiveLiveCategory());
        });
        this.sourceActivity.liveCatalogReplacements$
            .pipe(takeUntilDestroyed())
            .subscribe(
                ([sourceId]) => void this.refreshActiveLiveCategory(sourceId)
            );
        effect((onCleanup) => {
            const intervalId = window.setInterval(() => {
                this.currentTimeMs.set(Date.now());
            }, 30_000);

            onCleanup(() => clearInterval(intervalId));
        });

        // Read pending auto-open state once at mount and again on every
        // NavigationEnd. Arriving from another route (a collection's "open in
        // playlist", the dashboard, global search into another portal), the
        // Xtream shell mounts this layout only after its session bootstrap —
        // i.e. AFTER that navigation's NavigationEnd, which a subscription
        // made here can never observe; the history entry still carries the
        // keys, so the mount-time read is what serves those arrivals. The
        // NavigationEnd read covers re-navigation to the same /live route
        // while the component is reused (in-portal search, playlist switch).
        this.liveAutoOpenState.captureFromHistoryState();
        this.router.events
            .pipe(
                filter((e) => e instanceof NavigationEnd),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe(() => this.liveAutoOpenState.captureFromHistoryState());

        effect((onCleanup) => {
            const pendingId = this.pendingAutoOpenLiveItemId();
            if (
                !pendingId ||
                this.xtreamStore.selectedContentType() !== 'live'
            ) {
                return;
            }

            // Provider-local IDs can collide while the shared store switches playlists.
            const pendingPlaylistId =
                this.liveAutoOpenState.pendingPlaylistId();
            const playlistId = this.xtreamStore.currentPlaylist()?.id;
            if (
                !playlistId ||
                (pendingPlaylistId && playlistId !== pendingPlaylistId)
            ) {
                return;
            }

            const allChannels = this.getAllLiveStreams();
            const item = allChannels?.find(
                (channel) => Number(channel?.xtream_id) === pendingId
            );
            if (item) {
                this.completeAutoOpen(item);
                return;
            }
            if (!this.xtreamStore.isContentInitialized()) return;

            // A PWA search can explicitly include hidden categories. Resolve
            // those targets through the raw cache with parental locks applied.
            if (
                this.runtime.supportsXtreamSqliteDataSource ||
                !this.dataSource
            ) {
                if (allChannels?.length)
                    this.liveAutoOpenState.clearPendingItem();
                return;
            }
            if (!this.xtreamStore.selectedTypeContentReady()) return;

            const lockVersion = this.parentalLock.version();
            let current = true;
            onCleanup(() => {
                current = false;
            });
            void this.dataSource
                .getContentByXtreamId(
                    pendingId,
                    playlistId,
                    'live',
                    undefined,
                    undefined,
                    true
                )
                .catch(() => null)
                .then((hiddenItem) => {
                    if (
                        !current ||
                        this.parentalLock.version() !== lockVersion ||
                        this.pendingAutoOpenLiveItemId() !== pendingId ||
                        this.liveAutoOpenState.pendingPlaylistId() !==
                            pendingPlaylistId ||
                        this.xtreamStore.currentPlaylist()?.id !== playlistId ||
                        this.xtreamStore.selectedContentType() !== 'live'
                    )
                        return;
                    if (hiddenItem) this.completeAutoOpen(hiddenItem);
                    else this.liveAutoOpenState.clearPendingItem();
                });
        });

        effect(() => {
            const remoteControl = this.remoteControlBridge;
            if (!remoteControl?.updateRemoteControlStatus) {
                return;
            }

            const selectedContentType = this.xtreamStore.selectedContentType();
            const selectedItem = this.remoteLiveItem();
            const channels = this.getVisibleChannels();
            const activeProgram =
                selectedItem && this.supportsProviderEpg
                    ? this.usesSelectionForRemote()
                        ? (this.activeCatchupProgram() ?? this.currentEpgItem())
                        : this.externalGuide.confirmed()
                          ? this.guideNowPlayingProgram()
                          : null
                    : null;

            if (
                selectedContentType !== 'live' ||
                !(
                    selectedItem ||
                    this.remoteAnchor() ||
                    this.externalGuide.remoteTuningSource()
                )
            ) {
                remoteControl.updateRemoteControlStatus({
                    portal: 'xtream',
                    isLiveView: false,
                    supportsVolume: false,
                });
                return;
            }

            const currentIndex = channels.findIndex(
                (item) =>
                    Number(item.xtream_id) === Number(selectedItem?.xtream_id)
            );

            remoteControl.updateRemoteControlStatus({
                portal: 'xtream',
                isLiveView: true,
                channelName: selectedItem?.title ?? selectedItem?.name,
                channelNumber: currentIndex >= 0 ? currentIndex + 1 : undefined,
                epgTitle: activeProgram?.title,
                epgStart: activeProgram?.start,
                epgEnd: this.getProgramStop(activeProgram),
                supportsVolume: false,
            });
        });
    }

    ngOnInit() {
        this.disconnectRemoteControl = connectRemoteControl(
            this.remoteControlBridge,
            {
                channelChange: (...args) =>
                    this.handleRemoteChannelChange(...args),
                command: (command) => this.handleRemoteControlCommand(command),
            }
        );

        this.liveChannelSortMode.set(
            restoreNameSortMode(LIVE_CHANNEL_SORT_STORAGE_KEY)
        );
    }

    playLive(
        item: XtreamLiveChannelItem,
        startPlayback = !this.settingsStore.openStreamOnDoubleClick(),
        displayedChannels?: readonly XtreamLiveChannelItem[],
        remote = false,
        onConfirmed?: () => void
    ): void {
        const request = this.tuneRequests.begin();
        const { owner } = request;
        const launchesExternal =
            !!owner &&
            startPlayback &&
            !this.usesEmbeddedPlayer() &&
            this.externalGuide.hasSessionUpdates;
        if (owner) {
            const { playlistId } = owner;
            const revision =
                this.sourceActivity.liveCatalogRevision(playlistId);
            const readCommittedRow = this.mustReadLiveTune(
                playlistId,
                revision
            );
            if (readCommittedRow || launchesExternal) {
                const keepPanel =
                    launchesExternal &&
                    (remote || this.guide.isOpen()) &&
                    !!this.externalGuide.confirmed();
                const isCurrent = () =>
                    !this.destroyRef.destroyed &&
                    this.tuneRequests.isCurrent(request);
                const start = (tune: LiveTune | null) => {
                    if (!isCurrent() || !tune) return;
                    if (
                        tune.revision !==
                        this.sourceActivity.liveCatalogRevision(playlistId)
                    ) {
                        void this.readLiveTune(
                            playlistId,
                            item,
                            true,
                            isCurrent
                        ).then(start);
                        return;
                    }
                    if (
                        !tune.item ||
                        this.isLiveCategoryWithheld(playlistId, tune.categoryId)
                    )
                        return;
                    this.applyLivePlayback(
                        tune.item,
                        startPlayback,
                        displayedChannels,
                        remote,
                        tune.categoryId,
                        onConfirmed,
                        keepPanel
                    );
                };
                const categoryId = readCommittedRow
                    ? 'unknown'
                    : this.readLiveProviderCategoryId(item);
                if (categoryId === 'unknown')
                    void this.readLiveTune(
                        playlistId,
                        item,
                        readCommittedRow,
                        isCurrent
                    ).then(start);
                else start({ item, categoryId, revision });
                return;
            }
        }
        this.applyLivePlayback(
            item,
            startPlayback,
            displayedChannels,
            remote,
            undefined,
            onConfirmed
        );
    }

    private applyLivePlayback(
        item: XtreamLiveChannelItem,
        startPlayback: boolean,
        displayedChannels: readonly XtreamLiveChannelItem[] | undefined,
        remote: boolean,
        category?: number | null | 'unknown',
        onConfirmed?: () => void,
        keepPanel = false
    ): void {
        const streamUrl = keepPanel
            ? this.xtreamStore.constructStreamUrl(item, undefined, false)
            : this.guide.isOpen()
              ? this.xtreamStore.constructStreamUrl(item, (signal) =>
                    this.readGuideSchedule(item, signal)
                )
              : this.xtreamStore.constructStreamUrl(item);
        const tracksExternalPlayback =
            !this.usesEmbeddedPlayer() && this.externalGuide.hasSessionUpdates;
        const captureOnSelection = this.usesSelectionForRemote();
        const scope =
            displayedChannels ??
            (captureOnSelection || !remote
                ? this.channelNavigation.displayedChannels()
                : []);
        this.archivePreview =
            tracksExternalPlayback && !startPlayback
                ? { item, queue: scope }
                : undefined;
        const queuePolicy = remote
            ? displayedChannels
                ? 'replace'
                : 'preserve'
            : 'on-channel-change';
        if (captureOnSelection)
            this.channelNavigation.capture(item, scope, queuePolicy);
        const categoryId = this.resolveLiveProviderCategoryId(item, category);
        const playlist = this.xtreamStore.currentPlaylist();
        const playback: ResolvedPortalPlayback = {
            streamUrl,
            liveAutoTsUrl: playlist
                ? this.xtreamUrlService.constructAutoLiveTsUrl(
                      playlist,
                      item.xtream_id
                  )
                : undefined,
            userAgent: playlist?.userAgent,
            referer: playlist?.referrer,
            origin: playlist?.origin,
            title: item.title ?? item.name ?? '',
            thumbnail: item.poster_url ?? item.stream_icon ?? null,
            isLive: true,
            catalogIdentity: playlist
                ? { playlistId: playlist.id, type: 'live', id: item.xtream_id }
                : undefined,
        };
        if (!keepPanel) {
            this.panelCatchupProgram.set(null);
            if (!remote && !this.guide.isOpen())
                this.selectLiveItemCategory(item);
            this.activeLiveItemId.set(item.xtream_id);
            this.activeGuideItem.set(item);
            this.activeLiveProviderCategoryId = categoryId;
            this.activeOwner.set(this.externalGuide.owner());
            this.panelPlayback.set(playback);
        }
        const launchId =
            tracksExternalPlayback &&
            this.externalGuide.owner() &&
            streamUrl &&
            startPlayback
                ? crypto.randomUUID()
                : undefined;
        if (startPlayback && streamUrl) {
            const providerCategoryId = this.runtime
                .supportsXtreamSqliteDataSource
                ? this.readLiveProviderCategoryId(item)
                : null;
            this.recordRecentItem(
                streamUrl,
                {
                    xtreamId: item.xtream_id,
                    contentType: 'live',
                    playedContent: {
                        title: item.title ?? item.name ?? '',
                        posterUrl: item.poster_url ?? item.stream_icon,
                        categoryId: item.category_id,
                        ...(typeof providerCategoryId === 'number'
                            ? { liveCategoryXtreamId: providerCategoryId }
                            : {}),
                        tmdbId: item.tmdb_id ?? undefined,
                        releaseYear: item.release_year ?? undefined,
                    },
                },
                this.usesEmbeddedPlayer()
                    ? this.playbackSessionKey()
                    : undefined,
                launchId
            );
        }
        if (this.usesEmbeddedPlayer()) {
            this.confirmInlinePlayback(onConfirmed);
            return;
        }
        if (!startPlayback) return;
        this.externalGuide.start(
            playback,
            item,
            null,
            categoryId,
            this.channelNavigation.queueFor(item, scope, queuePolicy),
            {
                remote,
                onConfirmed,
                launchId,
                replaceWith:
                    remote || this.guide.isOpen()
                        ? this.settingsStore.player?.()
                        : undefined,
            }
        );
    }

    private confirmInlinePlayback(callback?: () => void): void {
        const player = this.inlinePlayer();
        this.tuneRequests.confirmInlineWhenReady(
            callback,
            !!player &&
                player.playback() === this.activePlayback() &&
                player.hasStartedPlayback()
        );
    }

    private retryInlinePlayback(): boolean {
        const player = this.inlinePlayer();
        return (
            !!player &&
            player.playback() === this.activePlayback() &&
            player.retryFailedPlayback()
        );
    }

    onInlinePlaybackStarted(playback: ResolvedPortalPlayback): void {
        if (playback !== this.activePlayback()) return;
        this.liveBackup.onPlaybackStarted();
        this.tuneRequests.confirmInline();
    }

    async onProgramActivated(event: EpgProgramActivationEvent): Promise<void> {
        const selectedItem = this.selectedLiveItem();
        if (!selectedItem?.xtream_id) {
            return;
        }

        if (
            event.type === 'download-catchup' ||
            event.type === 'copy-catchup-url'
        ) {
            await activateXtreamArchiveAction(
                event,
                this.xtreamStore.currentPlaylist(),
                selectedItem,
                this.archiveDownloadsAvailable(),
                {
                    copy: this.archiveCopy,
                    downloads: this.archiveDownloads,
                    urls: this.xtreamUrlService,
                }
            );
            return;
        }
        if (event.type === 'live') {
            this.playLive(selectedItem, true);
            return;
        }

        await this.playCatchup(event.program, selectedItem);
    }

    setLiveChannelSortMode(mode: NameSortMode): void {
        this.liveChannelSortMode.set(mode);
        persistNameSortMode(LIVE_CHANNEL_SORT_STORAGE_KEY, mode);
    }

    onLiveRootLoadMore(): void {
        this.xtreamStore.loadMoreContent();
    }

    /**
     * A click follows the double-click setting; a double click or Enter on a
     * row always starts playback, as in the channel list.
     */
    onLiveRootItemClick(item: unknown, explicit = false): void {
        this.playLive(
            item as XtreamLiveChannelItem,
            explicit ? true : undefined,
            this.liveRootItems() as unknown as XtreamLiveChannelItem[]
        );
    }

    /** A single click on a row waits for the second one when the setting asks. */
    onLiveRootRowClick(item: unknown): void {
        if (!this.settingsStore.openStreamOnDoubleClick()) {
            this.onLiveRootItemClick(item);
        }
    }

    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        this.guide.handleKey(event);
        if (event.defaultPrevented || this.guide.isOpen()) return;

        const zap = getChannelZapDirection(
            event,
            this.hostElement.nativeElement
        );
        if (zap) {
            if (this.handleRemoteChannelChange(zap)) event.preventDefault();
            return;
        }

        if (isLiveSidebarShortcut(event, this.hostElement.nativeElement)) {
            event.preventDefault();
            this.livePanels.toggleSidebar();
        }
    }

    returnToLivePlayback(): void {
        const source = this.archiveReturnSource();
        const item =
            source?.channel ??
            (this.activeCatchupProgram() && this.activeGuideItem()) ??
            this.selectedLiveItem();
        if (item?.xtream_id) this.playLive(item, true, source?.queue, !!source);
    }

    ngOnDestroy(): void {
        this.tuneRequests.invalidate();
        this.disconnectRemoteControl?.();
    }

    /** False when no channel is playing or tuning, so there is nothing to step from. */
    private handleRemoteChannelChange(
        direction: 'up' | 'down',
        steps?: number
    ): boolean {
        const selectionBased = this.usesSelectionForRemote();
        const tuning = selectionBased
            ? undefined
            : this.externalGuide.remoteTuningSource()?.channel;
        const anchor = this.remoteAnchor();
        const activeItem = tuning ?? this.remoteLiveItem() ?? anchor;
        if (!activeItem?.xtream_id) {
            return false;
        }

        const channels = this.getVisibleChannels();
        const nextItem = getAdjacentChannelItem(
            channels,
            activeItem.xtream_id,
            direction,
            (item) => item.xtream_id,
            steps
        );

        const socketless = this.usesEmbeddedPlayer()
            ? undefined
            : this.socketlessRemoteSource();
        const archive = socketless
            ? socketless.archive
            : selectionBased
              ? this.activeCatchupProgram()
              : this.guideArchiveProgram();
        if (!nextItem) return true;
        if (nextItem.xtream_id === activeItem.xtream_id) {
            if (tuning) return true;
            if (!archive && !anchor) {
                if (!this.usesEmbeddedPlayer()) return true;
                const playback = this.activePlayback();
                if (
                    playback?.isLive &&
                    this.activeLiveItemId() === nextItem.xtream_id
                ) {
                    if (this.retryInlinePlayback())
                        this.tuneRequests.invalidate();
                    return true;
                }
            }
        }

        this.playLive(nextItem, true, undefined, true);
        return true;
    }

    private handleRemoteControlCommand(command: {
        type:
            | 'channel-select-number'
            | 'volume-up'
            | 'volume-down'
            | 'volume-toggle-mute';
        number?: number;
    }): void {
        if (command.type !== 'channel-select-number' || !command.number) {
            return;
        }

        const channels = this.getVisibleChannels();
        const channel = getChannelItemByNumber(channels, command.number);
        if (!channel) {
            return;
        }

        const playing = this.usesSelectionForRemote()
            ? null
            : this.externalGuide.confirmed();
        if (
            playing?.item.xtream_id === channel.xtream_id &&
            !playing.archive &&
            !playing.session.playbackUnverified &&
            !this.externalGuide.isStopping()
        ) {
            this.tuneRequests.invalidate();
            const cancelled = this.externalGuide.cancelPendingSwitch(channel);
            if (cancelled)
                this.tuneRequests.afterCancellation(
                    cancelled,
                    channel.xtream_id,
                    () => this.playLive(channel, true, undefined, true)
                );
            return;
        }
        this.playLive(channel, true, undefined, true);
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        void launch;
    }

    private completeAutoOpen(item: XtreamLiveChannelItem): void {
        this.playLive(
            item,
            undefined,
            this.channelNavigation.channelsForAutoOpen(item)
        );
        this.xtreamStore.setSelectedItem(
            item as unknown as Record<string, unknown>
        );
        this.liveAutoOpenState.clearPendingItem();
        this.liveAutoOpenState.clearHistoryState();
    }

    private getAllLiveStreams(): XtreamLiveChannelItem[] {
        return this.xtreamStore.liveStreams() as unknown as XtreamLiveChannelItem[];
    }

    private getVisibleChannels(): XtreamLiveChannelItem[] {
        return [...this.channelNavigation.remoteChannels()];
    }

    private isLiveCategoryWithheld(
        playlistId: string,
        categoryId: number | null | 'unknown'
    ): boolean {
        return isXtreamLiveCategoryWithheld(this.parentalLock, {
            playlistId,
            categoryId,
        });
    }

    private enforceActiveLiveCategory(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (
            !playlistId ||
            !this.isLiveCategoryWithheld(
                playlistId,
                this.activeLiveProviderCategoryId
            )
        )
            return;
        this.tuneRequests.invalidate();
        if (
            !this.usesEmbeddedPlayer() &&
            this.externalGuide.restoreConfirmedPanel()
        )
            return;
        this.panelPlayback.set(null);
        this.activeLiveItemId.set(null);
        this.activeGuideItem.set(null);
        this.panelCatchupProgram.set(null);
        this.activeLiveProviderCategoryId = null;
    }

    private async refreshActiveLiveCategory(playlistId: string): Promise<void> {
        const item = this.activeGuideItem();
        const playback = this.activePlayback();
        if (!item || !playback || this.activeOwner()?.playlistId !== playlistId)
            return;
        const generation = ++this.liveCategoryLookupGeneration;
        this.activeLiveProviderCategoryId = 'unknown';
        const refreshed = await readRefreshedLivePlayback(
            this.databaseService,
            playlistId,
            item
        );
        if (
            this.destroyRef.destroyed ||
            generation !== this.liveCategoryLookupGeneration ||
            this.activePlayback() !== playback ||
            this.activeGuideItem() !== item
        )
            return;
        this.activeLiveProviderCategoryId = refreshed.categoryId;
        if (refreshed.item) {
            this.activeGuideItem.set(refreshed.item);
            if (this.usesSelectionForRemote())
                this.channelNavigation.replacePlayingCopy(refreshed.item);
        }
        this.enforceActiveLiveCategory();
    }

    /**
     * The provider category id the parental lock is keyed by. Electron rows
     * carry the SQLite category row id in `category_id` and the provider id
     * on the category row (`xtream_id`); the PWA carries the provider id on
     * both. A row whose category is not in the list resolves to null rather
     * than to a guess that could collide with a locked provider id.
     */
    private readLiveProviderCategoryId(
        item: XtreamLiveChannelItem
    ): number | null | 'unknown' {
        const categoryId = Number(item.category_id);
        if (!Number.isFinite(categoryId)) {
            return null;
        }
        if (!this.runtime.supportsXtreamSqliteDataSource) {
            return categoryId;
        }
        const category = (this.xtreamStore.liveCategories?.() ?? []).find(
            (candidate) =>
                Number((candidate as { id?: number }).id) === categoryId
        ) as { xtream_id?: number } | undefined;
        const providerId = Number(category?.xtream_id);
        return Number.isFinite(providerId) ? providerId : 'unknown';
    }

    private resolveLiveProviderCategoryId(
        item: XtreamLiveChannelItem,
        resolved?: number | null | 'unknown'
    ): number | null | 'unknown' {
        // Every resolution retires lookups from the previous selection.
        const generation = ++this.liveCategoryLookupGeneration;
        if (resolved !== undefined) return resolved;
        const providerId = this.readLiveProviderCategoryId(item);
        if (providerId !== 'unknown') return providerId;
        // Not in the visible list — a hidden category (search can play its
        // channels). Resolve through the unfiltered rows; until that lands
        // the id is unknown and a relock stops the channel.
        const owner = this.externalGuide.owner();
        if (owner) {
            void this.lookupLiveProviderCategoryId(owner.playlistId, item).then(
                (resolved) => {
                    if (
                        resolved === 'unknown' ||
                        generation !== this.liveCategoryLookupGeneration ||
                        !sameXtreamLiveOwner(
                            owner,
                            this.externalGuide.owner()
                        ) ||
                        this.activeLiveItemId() !== item.xtream_id
                    ) {
                        return;
                    }
                    this.activeLiveProviderCategoryId = resolved;
                    this.externalGuide.resolveCategory(
                        this.activeStreamUrl(),
                        item,
                        resolved
                    );
                }
            );
        }
        return 'unknown';
    }

    private mustReadLiveTune(playlistId: string, revision: number): boolean {
        return (
            revision !== 0 ||
            (this.runtime.supportsXtreamSqliteDataSource &&
                this.sourceActivity.isBusy(playlistId))
        );
    }

    private readLiveTune(
        playlistId: string,
        item: XtreamLiveChannelItem,
        readCommittedRow: boolean,
        isCurrent: () => boolean
    ): Promise<LiveTune | null> {
        const read = async () => {
            if (!isCurrent()) return null;
            const revision =
                this.sourceActivity.liveCatalogRevision(playlistId);
            if (readCommittedRow || revision)
                return {
                    ...(await readRefreshedLivePlayback(
                        this.databaseService,
                        playlistId,
                        item
                    )),
                    revision,
                };
            return {
                item,
                categoryId: await this.lookupLiveProviderCategoryId(
                    playlistId,
                    item
                ),
                revision,
            };
        };
        return this.runtime.supportsXtreamSqliteDataSource
            ? this.sourceActivity.runWhenIdle(playlistId, read)
            : read();
    }

    private async lookupLiveProviderCategoryId(
        playlistId: string,
        item: XtreamLiveChannelItem
    ): Promise<number | 'unknown'> {
        try {
            const rows = await this.databaseService.getAllXtreamCategories(
                playlistId,
                'live'
            );
            const categoryId = Number(item.category_id);
            const resolved = Number(
                rows.find((row) => Number(row.id) === categoryId)?.xtream_id
            );
            return Number.isFinite(resolved) ? resolved : 'unknown';
        } catch {
            return 'unknown';
        }
    }

    private selectLiveItemCategory(item: XtreamLiveChannelItem): void {
        const categoryId = Number(item.category_id);
        if (Number.isFinite(categoryId) && categoryId > 0) {
            this.xtreamStore.setSelectedCategory(categoryId);
        }
    }

    private async playCatchup(
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        displayedChannels?: readonly XtreamLiveChannelItem[]
    ): Promise<void> {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) {
            return;
        }

        const startTimestamp = getProgramTimestampSeconds(
            program.start,
            program.startTimestamp
        );
        const stopTimestamp = getProgramTimestampSeconds(
            program.stop,
            program.stopTimestamp
        );

        if (!startTimestamp || !stopTimestamp) {
            return;
        }

        const request = this.tuneRequests.begin();
        const preview = this.archivePreview;
        const fromPreview =
            preview &&
            sameXtreamLiveOwner(this.activeOwner(), request.owner) &&
            sameXtreamChannelCopy(preview.item, item);
        const queue = this.channelNavigation.queueFor(
            item,
            displayedChannels ??
                (fromPreview
                    ? preview.queue
                    : this.channelNavigation.displayedChannels()),
            displayedChannels || fromPreview ? 'replace' : 'on-channel-change'
        );
        const revision = this.sourceActivity.liveCatalogRevision(playlist.id);
        const readCommittedRow = this.mustReadLiveTune(playlist.id, revision);
        const categoryId = readCommittedRow
            ? 'unknown'
            : this.readLiveProviderCategoryId(item);
        const isCurrent = () =>
            !this.destroyRef.destroyed && this.tuneRequests.isCurrent(request);
        const tune =
            categoryId === 'unknown'
                ? await this.readLiveTune(
                      playlist.id,
                      item,
                      readCommittedRow,
                      isCurrent
                  )
                : { item, categoryId, revision };
        if (!tune?.item) return;
        const { item: channel, categoryId: resolved } = tune;
        const playbackAllowed = () =>
            isCurrent() &&
            tune.revision ===
                this.sourceActivity.liveCatalogRevision(playlist.id) &&
            !this.isLiveCategoryWithheld(playlist.id, resolved);
        if (!playbackAllowed()) return;
        const credentials = {
            allowedOutputFormats: playlist.allowedOutputFormats,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
            referrer: playlist.referrer,
            origin: playlist.origin,
        };
        const catchupUrl = await this.xtreamUrlService.resolveCatchupUrl(
            playlist.id,
            credentials,
            channel.xtream_id,
            startTimestamp,
            stopTimestamp,
            playlist.serverTimezone
        );
        if (!playbackAllowed()) return;
        const playbackQueue =
            channel !== item ? replaceXtreamQueuedCopy(queue, channel) : queue;

        // The archive is served by the same panel as the live stream, with
        // the same header requirements.
        const playback: ResolvedPortalPlayback = {
            streamUrl: catchupUrl,
            sourcePlaylistId: playlist.id,
            ...this.xtreamUrlService.getCatchupPlaybackExtras(
                catchupUrl,
                credentials,
                channel.xtream_id,
                startTimestamp,
                stopTimestamp,
                playlist.serverTimezone
            ),
            title: this.getCatchupPlaybackTitle(channel, program),
            thumbnail: channel.poster_url ?? channel.stream_icon ?? null,
            isLive: false,
            userAgent: playlist.userAgent,
            referer: playlist.referrer,
            origin: playlist.origin,
        };
        const inline = this.usesEmbeddedPlayer();
        if (this.usesSelectionForRemote()) {
            if (displayedChannels) {
                this.selectGuideLiveItem(channel, resolved);
                this.channelNavigation.capture(
                    channel,
                    playbackQueue,
                    'replace'
                );
            }
            this.activeLiveItemId.set(channel.xtream_id);
            this.activeLiveProviderCategoryId =
                this.resolveLiveProviderCategoryId(channel, resolved);
            this.activeOwner.set(request.owner);
            this.activeGuideItem.set(channel);
            this.panelCatchupProgram.set(program);
            this.panelPlayback.set(playback);
        }
        if (inline) return;

        this.externalGuide.start(
            playback,
            channel,
            program,
            resolved,
            playbackQueue,
            {
                replaceWith: this.guide.isOpen()
                    ? this.settingsStore.player?.()
                    : undefined,
            }
        );
    }

    private selectGuideLiveItem(
        item: XtreamLiveChannelItem,
        category?: number | null | 'unknown'
    ): void {
        this.activeLiveProviderCategoryId = this.resolveLiveProviderCategoryId(
            item,
            category
        );
        this.activeGuideItem.set(item);
        this.xtreamStore.setSelectedItem({ ...item });
        void this.xtreamStore.loadEpg((signal) =>
            this.readGuideSchedule(item, signal)
        );
    }

    private async readGuideSchedule(
        item: XtreamLiveChannelItem,
        signal: AbortSignal
    ) {
        const schedule = await this.guideSource.playbackSchedule(item, signal);
        return this.destroyRef.destroyed ? [] : schedule;
    }

    private toLiveEpgPanelSummary(
        program: EpgItem | EpgProgram | null | undefined
    ): LiveEpgPanelSummary | null {
        if (!program) {
            return null;
        }

        return {
            title: program.title,
            start: program.start,
            stop: this.getProgramStop(program),
        };
    }

    private getProgramStop(
        program: EpgItem | EpgProgram | null | undefined
    ): string | undefined {
        if (!program) {
            return undefined;
        }

        return (
            program.stop ??
            ('end' in program ? (program.end ?? undefined) : undefined)
        );
    }

    private get remoteControlBridge(): Window['electron'] | undefined {
        return this.runtime.supportsRemoteControl ? window.electron : undefined;
    }

    private getProgramTimestampMilliseconds(
        dateValue: string,
        unixTimestampValue?: number | string | null
    ): number | null {
        const unixTimestamp = getProgramTimestampSeconds(
            dateValue,
            unixTimestampValue
        );
        return unixTimestamp !== null ? unixTimestamp * 1000 : null;
    }

    private getCatchupPlaybackTitle(
        item: XtreamLiveChannelItem,
        program: EpgProgram
    ): string {
        const channelTitle = item.title ?? item.name ?? '';
        if (!program.title) {
            return channelTitle;
        }

        return channelTitle
            ? `${channelTitle} - ${program.title}`
            : program.title;
    }
}
