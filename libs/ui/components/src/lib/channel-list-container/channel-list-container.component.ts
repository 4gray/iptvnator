import { CommonModule } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    Injector,
    Input,
    input,
    OnDestroy,
    OnInit,
    output,
    signal,
    untracked,
} from '@angular/core';
import {
    takeUntilDestroyed,
    toObservable,
    toSignal,
} from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { NotificationService } from '@iptvnator/services/notifications';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EpgService } from '@iptvnator/epg/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { queryParamSignal } from '@iptvnator/portal/shared/util';
import {
    ChannelActions,
    ChannelVisibilityService,
    FavoritesActions,
    injectChannelVisibility,
    PlaylistActions,
    resolveChannelEpgLookupKey,
    selectActive,
    selectFavorites,
    selectFavoritesReady,
} from '@iptvnator/m3u-state';
import {
    BehaviorSubject,
    combineLatest,
    debounceTime,
    filter,
    firstValueFrom,
    map,
    merge,
    Subscription,
} from 'rxjs';
import {
    EpgPreferencesService,
    ParentalLockService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    categorySelectionClientFor,
    categorySelectionInitialized,
} from '@iptvnator/services/category-selection';
import {
    ALL_CATEGORIES_WITHHELD,
    foldSearchText,
    Channel,
    EpgProgram,
    epgProviderClockMs,
    isM3uRecentlyViewedItem,
    m3uChannelIdentity,
    normalizeStalkerDate,
    PlaylistMeta,
    PlaylistRecentlyViewedItem,
    withoutHiddenChannels,
} from '@iptvnator/shared/interfaces';
import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import { observePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { normalizeEpgUrls } from '@iptvnator/shared/m3u-utils';
import { AllChannelsViewComponent } from './all-channels-view/all-channels-view.component';
import { isM3uChannelListFastPathEnabled } from './epg-enrichment.util';
import {
    EPG_REFRESH_GAP_DELAY_MS,
    EpgGapTracker,
    EpgRefreshTimer,
    nextEpgRefreshDelayMs,
} from './epg-refresh-schedule';
import {
    isVisibleRowsEpgEnabled,
    mergeVisibleEpg,
    missingEpgKeys,
    VISIBLE_EPG_FETCH_DEBOUNCE_MS,
    VisibleEpgKeys,
} from './visible-epg-keys';
import { FavoritesViewComponent } from './favorites-view/favorites-view.component';
import { GroupsViewComponent } from './groups-view/groups-view.component';
import type { GroupManagementDialogGroup } from './groups-view/group-management-dialog/group-management-dialog.component';
import {
    RecentViewComponent,
    RecentViewItem,
} from './recent-view/recent-view.component';
import { ChannelListLoadingStateComponent } from '../channel-list-loading-state/channel-list-loading-state.component';
import { StateViewComponent } from '@iptvnator/ui/state';

function groupChannelsByTitle(channels: Channel[]): Map<string, Channel[]> {
    const groups = new Map<string, Channel[]>();
    for (const channel of channels) {
        const key = channel.group?.title ?? '';
        const list = groups.get(key);
        if (list) {
            list.push(channel);
        } else {
            groups.set(key, [channel]);
        }
    }
    return groups;
}

function mapChannelsByFirstUrl(channels: Channel[]): Map<string, Channel> {
    const channelsByUrl = new Map<string, Channel>();

    for (const channel of channels) {
        const channelUrl = channel.url;
        if (!channelsByUrl.has(channelUrl)) {
            channelsByUrl.set(channelUrl, channel);
        }
    }

    return channelsByUrl;
}

const EPG_AVAILABILITY_REFRESH_DEBOUNCE_MS = 2000;

/** Full refreshes that retry a metadata read which found nothing. */
const EPG_METADATA_RETRIES = 3;

@Component({
    selector: 'app-channel-list-container',
    templateUrl: './channel-list-container.component.html',
    styleUrls: ['./channel-list-container.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [VisibleEpgKeys],
    imports: [
        StateViewComponent,
        AllChannelsViewComponent,
        ChannelListLoadingStateComponent,
        CommonModule,
        FavoritesViewComponent,
        GroupsViewComponent,
        MatIconModule,
        RecentViewComponent,
        TranslatePipe,
    ],
})
export class ChannelListContainerComponent implements OnInit, OnDestroy {
    private readonly epgService = inject(EpgService);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly notifications = inject(NotificationService);
    private readonly store = inject(Store);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    /** Route-aware playlist ID for recent-item mutations */
    private readonly resolvedPlaylistId =
        this.playlistContext.resolvedPlaylistId;
    protected readonly activePlaylist = this.playlistContext.activePlaylist;

    /** Map of channel ID to current EPG program */
    readonly channelEpgMap = signal(new Map<string, EpgProgram | null>());
    readonly channelIconMap = signal(new Map<string, string>());

    /** Rollback path only: the fixed one-minute refetch of every channel. */
    private epgRefreshInterval?: number;
    /** Refetches the current programmes when the earliest one ends. */
    private readonly epgRefreshTimer = new EpgRefreshTimer();
    private readonly epgGaps = new EpgGapTracker();
    private epgMetadataEmptyReads = 0;
    /** In-flight EPG fetches; cancelled on supersede so stale maps never land. */
    private epgProgramFetchSubscription?: Subscription;
    /** Keys of the rendered rows; see visible-epg-keys.ts. */
    private readonly visibleEpgKeys = inject(VisibleEpgKeys);
    private epgVisibleFetchSubscription?: Subscription;
    private readonly visibleEpgKeyChanges = this.visibleEpgKeys.changes
        .pipe(debounceTime(VISIBLE_EPG_FETCH_DEBOUNCE_MS), takeUntilDestroyed())
        .subscribe(() => this.fetchMissingVisiblePrograms());
    private epgMetadataFetchSubscription?: Subscription;

    /** Global progress tick signal - triggers re-computation of progress percentages */
    readonly progressTick = signal(0);

    /** Interval for global progress updates */
    private progressInterval?: number;
    private epgAvailabilitySubscription?: Subscription;

    /** Whether to show EPG data in channel items */
    private readonly globalEpgUrls = computed(() =>
        normalizeEpgUrls(this.settingsStore.epgUrl())
    );
    readonly playlistEpgUrls = computed(() => {
        const playlist = this.activePlaylist();
        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return [];
        }

        return normalizeEpgUrls(playlist.epgUrls ?? []);
    });
    readonly shouldShowEpg = computed(
        () =>
            this.epgPreferences.enabled() &&
            this.runtime.supportsEpg &&
            (this.globalEpgUrls().length > 0 ||
                this.playlistEpgUrls().length > 0)
    );
    private readonly epgSourceRefreshKey = computed(() => {
        if (!this.epgPreferences.enabled() || !this.runtime.supportsEpg) {
            return '';
        }

        const globalUrls = this.globalEpgUrls();
        const playlistUrls = this.playlistEpgUrls();
        if (globalUrls.length === 0 && playlistUrls.length === 0) {
            return '';
        }

        return JSON.stringify({
            globalUrls: Array.from(new Set(globalUrls)).sort(),
            playlistUrls: Array.from(new Set(playlistUrls)).sort(),
            // Preferring guide logos widens the icon lookup to channels that
            // carry their own tvg-logo, so a change refetches the metadata.
            preferEpgLogos: this.preferEpgLogos(),
        });
    });
    private readonly preferEpgLogos = computed(
        () => this.settingsStore.preferEpgChannelLogos?.() ?? false
    );
    readonly openStreamOnDoubleClick = computed(() =>
        this.settingsStore.openStreamOnDoubleClick()
    );

    /** Item size for virtual scroll - compact when no EPG */
    readonly itemSize = computed(() => (this.shouldShowEpg() ? 68 : 52));

    /** Active view (all, groups, favorites, recent) */
    readonly activeView = input<string>('all');
    readonly channelsLoading = input(false);
    readonly recentItems = input<PlaylistRecentlyViewedItem[]>([]);
    readonly sidebarWidth = input<number | null>(null);
    /**
     * Search term supplied by the host instead of the workspace header's
     * `?q=` query parameter — the fullscreen channel panel has its own field
     * because the header is not reachable in fullscreen. `null` keeps the
     * route-driven term.
     */
    readonly searchTerm = input<string | null>(null);
    /**
     * Drops the per-view chrome (the favorites/recent context header and the
     * all-channels/groups title, sort and collapse headers). The fullscreen
     * channel panel picks the view with its own switcher and owns the search
     * row, so those headers would only stack under it. Sorting still follows
     * the sidebar's persisted choice.
     */
    readonly compact = input(false);
    /**
     * Whether the list's title is the page's h1. False while the content
     * beside the list names the page itself (an M3U movie's detail).
     */
    readonly pageHeading = input(true);
    /**
     * A second list instance beside the sidebar (the fullscreen channel
     * panel) must not stop playback when it unmounts; only the page's own
     * list owns the active channel.
     */
    readonly resetActiveChannelOnDestroy = input(true);
    readonly sidebarWidthRequested = output<number>();
    readonly sidebarWidthRequestEnded = output<number>();
    readonly sidebarToggleRequested = output<void>();
    /** Groups view only: the group whose channels are currently listed. */
    readonly selectedGroupChange = output<string | null>();
    private readonly routeSearchTerm = queryParamSignal(
        this.route,
        'q',
        (value) => foldSearchText((value ?? '').trim())
    );
    readonly workspaceSearchTerm = computed(() => {
        const hostTerm = this.searchTerm();
        if (hostTerm !== null) {
            return foldSearchText(hostTerm.trim());
        }
        return this.routeSearchTerm();
    });

    readonly currentUrl = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map((event) => (event as NavigationEnd).urlAfterRedirects)
        ),
        { initialValue: this.router.url }
    );

    readonly viewTitle = computed(() => {
        const view = this.activeView();
        const url = this.currentUrl();
        if (view === 'all') return 'CHANNELS.ALL_CHANNELS';
        if (view === 'groups') return 'CHANNELS.GROUPS';
        if (view === 'recent') return 'PORTALS.SIDEBAR.RECENT';
        if (view === 'favorites') {
            return url.includes('/workspace/global-favorites')
                ? 'HOME.PLAYLISTS.GLOBAL_FAVORITES'
                : 'CHANNELS.FAVORITES';
        }
        return '';
    });

    /** Channels array */
    _channelList: Channel[] = [];
    private readonly channelListSignal = signal<Channel[]>([]);
    private channelList$ = new BehaviorSubject<Channel[]>([]);
    private lastEpgSourceRefreshKey = '';
    private readonly epgSourceRefreshEffect = effect(() => {
        const refreshKey = this.epgSourceRefreshKey();
        if (refreshKey === this.lastEpgSourceRefreshKey) {
            return;
        }

        this.lastEpgSourceRefreshKey = refreshKey;
        if (!refreshKey) {
            if (isM3uChannelListFastPathEnabled()) {
                untracked(() => {
                    this.fetchEpgForChannels(this._channelList);
                });
            }
            return;
        }
        if (this._channelList.length === 0) {
            return;
        }

        untracked(() => {
            this.fetchEpgForChannels(this._channelList);
        });
    });
    private appliedEpgOffsetMinutes: number | null = null;
    /**
     * A changed display offset moves "now" in the provider's clock, so the
     * current-programme map is fetched again (`EpgService` tags its cache
     * with the offset, so this is a real refetch rather than a cache hit).
     * The first run only records the initial value.
     */
    private readonly epgOffsetRefreshEffect = effect(() => {
        const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
        if (this.appliedEpgOffsetMinutes === offsetMinutes) {
            return;
        }
        const isInitial = this.appliedEpgOffsetMinutes === null;
        this.appliedEpgOffsetMinutes = offsetMinutes;
        if (isInitial || this._channelList.length === 0) {
            return;
        }

        untracked(() => {
            this.fetchEpgForChannels(this._channelList);
        });
    });

    get channelList(): Channel[] {
        return this._channelList;
    }

    @Input()
    set channelList(value: Channel[]) {
        const safeValue = value ?? [];
        this._channelList = safeValue;
        this.channelListSignal.set(safeValue);
        this.channelList$.next(safeValue);
        this.epgMetadataEmptyReads = 0;
        this.fetchEpgForChannels(safeValue);
    }

    private readonly injector = inject(Injector);
    private readonly syncedGroups = signal<
        | {
              sourceId: string;
              scope: string;
              selection?: CategorySelectionSnapshot;
              unavailable?: boolean;
          }
        | undefined
    >(undefined);
    private readonly syncedGroupsEffect = effect((onCleanup) => {
        const sourceId = this.lockPlaylistId();
        const client = categorySelectionClientFor(this.injector);
        if (!sourceId || !client) {
            this.syncedGroups.set(undefined);
            return;
        }
        const scope = client.observe();
        if (!client.mayRequireSelection(sourceId)) {
            this.syncedGroups.set(undefined);
            return;
        }
        const target = { sourceId, provider: 'm3u', section: 'live' } as const;
        const cached = client.peek(target);
        this.syncedGroups.set({
            sourceId,
            scope,
            selection: cached,
            unavailable: !cached,
        });
        let current = true;
        onCleanup(() => {
            current = false;
        });
        void client.read(target).then(
            (selection) => {
                if (current)
                    this.syncedGroups.set({ sourceId, scope, selection });
            },
            () => {
                if (current)
                    this.syncedGroups.set({
                        sourceId,
                        scope,
                        unavailable: true,
                    });
            }
        );
    });

    readonly hiddenGroupTitles = computed(() => {
        const playlist = this.activePlaylist();

        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return [];
        }

        const synced = this.syncedGroups();
        if (synced?.sourceId === playlist._id) {
            if (synced.unavailable || synced.scope !== observePersonalScope())
                return this.managementGroups().map((group) => group.key);
            if (
                synced.selection &&
                categorySelectionInitialized(synced.selection)
            ) {
                const enabled = compileCategorySelection(synced.selection);
                return this.managementGroups()
                    .filter((group) => !enabled(group.key))
                    .map((group) => group.key);
            }
        }
        return playlist.hiddenGroupTitles ?? [];
    });

    /** The M3U playlist the parental lock keys its group locks by. */
    protected readonly lockPlaylistId = computed(() => {
        const playlist = this.activePlaylist();
        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return null;
        }
        return playlist._id;
    });
    /** Locked group titles for the management dialog; `null` while the lock is off. */
    readonly lockedGroupTitles = computed<string[] | null>(() => {
        this.parentalLock.version();
        const playlistId = this.lockPlaylistId();
        if (!playlistId || !this.parentalLock.enabled()) {
            return null;
        }
        return this.parentalLock.lockedGroupTitles(playlistId);
    });
    /**
     * Groups of this playlist the lock currently withholds; the groups rail
     * shows one "N locked · Enter PIN to show" row for them, as the portal
     * category rail does.
     */
    readonly withheldGroupCount = computed(() => {
        const withheld = this.withheldGroupTitles();
        if (withheld.size === 0) {
            return 0;
        }
        return this.managementGroups().filter((group) =>
            withheld.has(group.key)
        ).length;
    });
    /**
     * Whether the channel views render instead of the generic empty state.
     * With every M3U group locked the filtered list is empty, yet the groups
     * view must still render: it carries the "N locked · Enter PIN to show"
     * row, the only in-context way back.
     */
    readonly showChannelViews = computed(
        () =>
            this.displayedChannels().length > 0 ||
            (this.activeView() === 'groups' && this.withheldGroupCount() > 0)
    );
    /** Group titles currently withheld: locked AND the lock is active. */
    private readonly withheldGroupTitles = computed(() => {
        this.parentalLock.version();
        const playlistId = this.lockPlaylistId();
        if (!playlistId || !this.parentalLock.active()) {
            return new Set<string>();
        }
        if (this.parentalLock.withholdsEverything?.()) {
            return ALL_CATEGORIES_WITHHELD;
        }
        return new Set(this.parentalLock.lockedGroupTitles(playlistId));
    });
    /**
     * Every channel of the playlist minus the withheld groups. All views,
     * the fullscreen panel and numeric zapping derive from this list, so a
     * locked group cannot resurface through any of them.
     */
    private readonly visibleChannelList = computed(() => {
        const withheld = this.withheldGroupTitles();
        const channels = this.channelListSignal();
        if (withheld.size === 0) {
            return channels;
        }
        return channels.filter(
            (channel) => !withheld.has(channel.group?.title ?? '')
        );
    });
    private readonly visibleChannelList$ = toObservable(
        this.visibleChannelList
    );
    /** Every group with its size, locked ones included, for the management dialog. */
    readonly managementGroups = computed<GroupManagementDialogGroup[]>(() =>
        Array.from(
            groupChannelsByTitle(this.channelListSignal()).entries(),
            ([key, channels]) => ({ key, count: channels.length })
        )
    );

    /** Displayed channels - the playlist minus the parental lock's withheld groups */
    readonly displayedChannels = computed(() => {
        return this.visibleChannelList();
    });

    private readonly channelVisibilityService = inject(
        ChannelVisibilityService
    );
    private readonly channelVisibility = injectChannelVisibility(() =>
        this.lockPlaylistId()
    );
    /** Without the channels the user hid; Favorites and Recent keep them. */
    private readonly listedChannels = computed(() =>
        withoutHiddenChannels(
            this.displayedChannels(),
            this.channelVisibility(),
            m3uChannelIdentity
        )
    );

    /** Channels shown in All Channels: excludes both parental-locked and hidden groups. */
    readonly allViewChannels = computed(() => {
        const channels = this.listedChannels();
        const hidden = this.hiddenGroupTitles();
        if (hidden.length === 0) {
            return channels;
        }
        const hiddenSet = new Set(hidden);
        return channels.filter(
            (channel) => !hiddenSet.has(channel.group?.title ?? '')
        );
    });

    /** Object with channels sorted by groups */
    readonly groupedChannels = computed(() =>
        groupChannelsByTitle(this.listedChannels())
    );

    readonly recentChannelItems = computed<RecentViewItem[]>(() => {
        const fastPath = isM3uChannelListFastPathEnabled();
        const recentItems = this.recentItems().filter(isM3uRecentlyViewedItem);
        if (fastPath && recentItems.length === 0) {
            return [];
        }

        const channels = this.visibleChannelList();
        if (fastPath && channels.length === 0) {
            return [];
        }

        const channelsByUrl = new Map(
            channels.map((channel) => [channel.url, channel] as const)
        );
        const channelsById = new Map(
            channels.map((channel) => [channel.id, channel] as const)
        );
        const seenUrls = new Set<string>();

        return recentItems
            .sort(
                (a, b) =>
                    new Date(normalizeStalkerDate(b.added_at)).getTime() -
                    new Date(normalizeStalkerDate(a.added_at)).getTime()
            )
            .reduce<RecentViewItem[]>((acc, item) => {
                const channelUrl = item.url?.trim();
                if (!channelUrl || seenUrls.has(channelUrl)) {
                    return acc;
                }

                const channel =
                    channelsByUrl.get(channelUrl) ||
                    (item.channel_id
                        ? channelsById.get(item.channel_id)
                        : undefined);

                if (!channel) {
                    return acc;
                }

                seenUrls.add(channel.url);
                acc.push({
                    channel,
                    viewedAt: normalizeStalkerDate(item.added_at),
                });
                return acc;
            }, []);
    });

    /** Selected channel */
    readonly activeChannel = this.store.selectSignal(selectActive);

    /** Active channel URL for highlighting */
    readonly activeChannelUrl = computed(() => this.activeChannel()?.url);

    /** Set of favorite channel URLs for quick lookup */
    readonly canFavorite = this.store.selectSignal(selectFavoritesReady);
    private readonly _favorites = this.store.selectSignal(selectFavorites);
    readonly favoriteIds = computed(() => new Set(this._favorites()));

    /** List with favorites */
    favorites$ = combineLatest([
        this.store.select(selectFavorites),
        this.visibleChannelList$,
    ]).pipe(
        map(([favoriteChannelIds, channelList]) => {
            if (
                isM3uChannelListFastPathEnabled() &&
                (favoriteChannelIds.length === 0 || channelList.length === 0)
            ) {
                return [];
            }

            const channelsByUrl = mapChannelsByFirstUrl(channelList);

            return favoriteChannelIds
                .map((favoriteChannelId) =>
                    channelsByUrl.get(favoriteChannelId)
                )
                .filter((channel): channel is Channel => channel !== undefined);
        })
    );

    ngOnInit(): void {
        // `epgAvailable$` repeats `true` after every schedule read, so it is
        // no sign of new data; the kill switch restores listening to it.
        const epgInvalidations$ = [
            ...(isM3uChannelListFastPathEnabled()
                ? []
                : [
                      this.epgService.epgAvailable$.pipe(
                          filter((available) => available)
                      ),
                  ]),
            ...(this.epgService.epgDataRefreshed$
                ? [this.epgService.epgDataRefreshed$]
                : []),
        ];
        this.epgAvailabilitySubscription = merge(...epgInvalidations$)
            .pipe(debounceTime(EPG_AVAILABILITY_REFRESH_DEBOUNCE_MS))
            .subscribe(() => {
                this.fetchEpgForChannels(this._channelList);
            });

        // The fast path refetches at programme boundaries instead (see
        // scheduleProgramRefresh); the kill switch restores the old poll.
        if (!isM3uChannelListFastPathEnabled()) {
            this.epgRefreshInterval = window.setInterval(() => {
                this.fetchEpgForChannels(this._channelList);
            }, 60000);
        }

        // Set up global progress update interval (every 30 seconds)
        this.progressInterval = window.setInterval(() => {
            if (
                !isM3uChannelListFastPathEnabled() ||
                (this.shouldShowEpg() && this.channelEpgMap().size > 0)
            ) {
                this.progressTick.update((v) => v + 1);
            }
        }, 30000);
    }

    ngOnDestroy(): void {
        if (this.resetActiveChannelOnDestroy()) {
            this.store.dispatch(ChannelActions.resetActiveChannel());
        }

        if (this.epgRefreshInterval) {
            clearInterval(this.epgRefreshInterval);
        }
        this.epgRefreshTimer.cancel();

        if (this.progressInterval) {
            clearInterval(this.progressInterval);
        }

        this.epgAvailabilitySubscription?.unsubscribe();
        this.epgProgramFetchSubscription?.unsubscribe();
        this.epgVisibleFetchSubscription?.unsubscribe();
        this.epgMetadataFetchSubscription?.unsubscribe();
        this.channelList$.complete();
    }

    /**
     * Fetches EPG data for all channels
     */
    private fetchEpgForChannels(channels: Channel[]): void {
        const fastPath = isM3uChannelListFastPathEnabled();

        // A fetch started for a previous channel list, EPG scope or display
        // offset must not install its map after this one: cancel it first.
        this.epgProgramFetchSubscription?.unsubscribe();
        this.epgVisibleFetchSubscription?.unsubscribe();
        this.epgMetadataFetchSubscription?.unsubscribe();
        this.epgRefreshTimer.cancel();
        this.epgGaps.restartDiscovery();

        const epgEnabled = this.epgPreferences.enabled();
        if (!channels || channels.length === 0 || (fastPath && !epgEnabled)) {
            if (!fastPath || this.channelEpgMap().size > 0) {
                this.channelEpgMap.set(new Map());
            }
            if (!fastPath || this.channelIconMap().size > 0) {
                this.channelIconMap.set(new Map());
            }
            return;
        }

        const epgLookupOptions = this.getPlaylistEpgLookupOptions();
        const fetchPrograms = !fastPath || this.shouldShowEpg();
        if (fetchPrograms) {
            this.fetchCurrentPrograms(channels, epgLookupOptions);
        } else if (this.channelEpgMap().size > 0) {
            this.channelEpgMap.set(new Map());
        }

        // Without the preference only logo-less channels need the guide's
        // icon; with it every channel does. The main process answers either
        // in one batched, indexed read.
        const preferEpgLogos = this.preferEpgLogos();
        const metadataChannelIds = Array.from(
            new Set(
                channels
                    .filter(
                        (channel) =>
                            !fastPath ||
                            preferEpgLogos ||
                            !channel.tvg?.logo?.trim()
                    )
                    .map((channel) => resolveChannelEpgLookupKey(channel))
                    .filter((id) => !!id)
            )
        );
        if (fastPath && metadataChannelIds.length === 0) {
            if (this.channelIconMap().size > 0) {
                this.channelIconMap.set(new Map());
            }
            return;
        }

        this.epgMetadataFetchSubscription = this.epgService
            .getChannelMetadataForChannels(metadataChannelIds, epgLookupOptions)
            .subscribe((metadataMap) => {
                // A failed read looks like a guide with no metadata at all
                // (an empty map, or null for every id): retry it at the next
                // few refreshes, a bounded cost for a list the guide lacks.
                const empty = ![...metadataMap.values()].some(Boolean);
                this.epgMetadataEmptyReads =
                    metadataChannelIds.length > 0 && empty
                        ? this.epgMetadataEmptyReads + 1
                        : 0;
                // Without programme lookups no boundary timer runs; retry
                // on the gap pace instead.
                if (
                    fastPath &&
                    !fetchPrograms &&
                    this.epgMetadataEmptyReads > 0 &&
                    this.epgMetadataEmptyReads <= EPG_METADATA_RETRIES
                ) {
                    this.epgRefreshTimer.schedule(
                        EPG_REFRESH_GAP_DELAY_MS,
                        () => this.fetchEpgForChannels(this._channelList)
                    );
                }
                const iconMap = new Map<string, string>();
                metadataMap.forEach((metadata, channelId) => {
                    const iconUrl = metadata?.iconUrl?.trim() || '';
                    if (!fastPath || iconUrl) {
                        iconMap.set(channelId, iconUrl);
                    }
                });
                this.channelIconMap.set(iconMap);
            });
    }

    /**
     * Current programmes only; channel icons do not change with the clock,
     * so a boundary refresh leaves the metadata fetch out.
     */
    private fetchCurrentPrograms(
        channels: Channel[],
        epgLookupOptions: { sourceUrls: string[] } | undefined
    ): void {
        this.epgProgramFetchSubscription?.unsubscribe();
        this.epgVisibleFetchSubscription?.unsubscribe();
        this.epgGaps.scopeTo(this.epgSourceRefreshKey());
        // Only the rendered rows show a programme, so only they are asked
        // for; rows that scroll in later are added by
        // fetchMissingVisiblePrograms.
        const visibleOnly = isVisibleRowsEpgEnabled();
        const programChannelIds = visibleOnly
            ? this.visibleEpgKeys.keys()
            : Array.from(
                  new Set(
                      channels
                          .map((channel) => resolveChannelEpgLookupKey(channel))
                          .filter((id) => !!id)
                  )
              );
        this.epgProgramFetchSubscription = this.epgService
            .getCurrentProgramsForChannels(programChannelIds, epgLookupOptions)
            .subscribe((answer) => {
                const epgMap = visibleOnly
                    ? mergeVisibleEpg(
                          new Map(),
                          programChannelIds,
                          answer,
                          programChannelIds
                      )
                    : answer;
                this.channelEpgMap.set(epgMap);
                this.scheduleProgramRefresh(epgMap);
                // Rows rendered while this lookup was in flight.
                this.fetchMissingVisiblePrograms();
            });
    }

    /** Adds the programmes of rows that were rendered since the last fetch. */
    private fetchMissingVisiblePrograms(): void {
        if (
            !isVisibleRowsEpgEnabled() ||
            !this.shouldShowEpg() ||
            !this.epgPreferences.enabled() ||
            this._channelList.length === 0
        ) {
            return;
        }
        const missing = missingEpgKeys(
            this.visibleEpgKeys.keys(),
            this.channelEpgMap()
        );
        if (missing.length === 0) {
            return;
        }
        this.epgVisibleFetchSubscription?.unsubscribe();
        this.epgVisibleFetchSubscription = this.epgService
            .getCurrentProgramsForChannels(
                missing,
                this.getPlaylistEpgLookupOptions()
            )
            .subscribe((answer) => {
                const merged = mergeVisibleEpg(
                    this.channelEpgMap(),
                    missing,
                    answer,
                    this.visibleEpgKeys.keys()
                );
                this.channelEpgMap.set(merged);
                this.scheduleProgramRefresh(merged, true);
            });
    }

    private scheduleProgramRefresh(
        epgMap: ReadonlyMap<string, EpgProgram | null>,
        partialUpdate = false
    ): void {
        if (!isM3uChannelListFastPathEnabled()) {
            return;
        }
        const timer = this.epgRefreshTimer;
        const schedule = partialUpdate
            ? timer.scheduleNoLater.bind(timer)
            : timer.schedule.bind(timer);
        const providerNowMs = epgProviderClockMs(
            Date.now(),
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
        schedule(
            nextEpgRefreshDelayMs(
                epgMap,
                providerNowMs,
                this.epgGaps.hasGaps(epgMap)
            ),
            () =>
                this.epgMetadataEmptyReads > 0 &&
                this.epgMetadataEmptyReads <= EPG_METADATA_RETRIES
                    ? this.fetchEpgForChannels(this._channelList)
                    : this.fetchCurrentPrograms(
                          this._channelList,
                          this.getPlaylistEpgLookupOptions()
                      )
        );
    }

    private getPlaylistEpgLookupOptions():
        { sourceUrls: string[] } | undefined {
        const sourceUrls = this.playlistEpgUrls();
        return sourceUrls.length > 0 ? { sourceUrls } : undefined;
    }

    /**
     * Handles channel selection from any tab
     */
    onChannelSelected(channel: Channel): void {
        this.store.dispatch(ChannelActions.setActiveChannel({ channel }));
    }

    onClearSearchRequested(): void {
        if (this.searchTerm() !== null) {
            return;
        }
        void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { q: null },
            queryParamsHandling: 'merge',
        });
    }

    onChannelPlaybackRequested(channel: Channel): void {
        this.store.dispatch(
            ChannelActions.setActiveChannel({
                channel,
                startPlayback: true,
            })
        );
    }

    /**
     * Handles favorite toggle from favorites tab
     */
    onFavoriteToggled(event: { channel: Channel; event: MouseEvent }): void {
        event.event.stopPropagation();
        if (!this.canFavorite()) return;
        this.store.dispatch(
            FavoritesActions.updateFavorites({ channel: event.channel })
        );
    }

    async onLockedGroupTitlesChanged(
        lockedGroupTitles: string[]
    ): Promise<void> {
        await this.saveGroupLocks(lockedGroupTitles);
    }

    /**
     * One group from the right-click menu, behind the PIN, applied inside
     * the store's queue. The playlist is captured before the prompt and must
     * still be the open one afterwards: two playlists can share a group
     * name, and the edit must not land on the other one.
     */
    async onGroupLockToggled(change: {
        groupKey: string;
        locked: boolean;
    }): Promise<void> {
        const playlistId = this.lockPlaylistId();
        if (
            !playlistId ||
            !(await this.parentalLock.requestUnlock()) ||
            this.lockPlaylistId() !== playlistId
        ) {
            return;
        }
        await this.saveGroupLocks(
            (current) =>
                change.locked
                    ? [...new Set([...current, change.groupKey])]
                    : current.filter((title) => title !== change.groupKey),
            playlistId
        );
    }

    private async saveGroupLocks(
        groupTitles: string[] | ((current: readonly string[]) => string[]),
        playlistId = this.lockPlaylistId()
    ): Promise<void> {
        if (!playlistId) {
            return;
        }
        // The dialog has closed by now, so a failed write (storage full or
        // unavailable, app-state IPC failure) must be reported here, or the
        // user relocks believing the chosen groups are protected.
        const saved = await this.parentalLock.setM3uLocks(
            playlistId,
            groupTitles
        );
        if (!saved) {
            this.notifications.error('PARENTAL_LOCK.SAVE_FAILED');
        }
    }

    onHiddenGroupTitlesChanged(hiddenGroupTitles: string[]): void {
        const playlist = this.activePlaylist();

        if (!playlist || playlist.serverUrl || playlist.macAddress) {
            return;
        }

        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: playlist._id,
                    hiddenGroupTitles,
                } as PlaylistMeta,
            })
        );
    }

    /**
     * Handles favorites reorder from drag-drop
     */
    onFavoritesReordered(channelIds: string[]): void {
        if (!this.canFavorite()) return;
        this.store.dispatch(FavoritesActions.setFavorites({ channelIds }));
    }

    hideChannel(channel: Channel): void {
        const playlistId = this.lockPlaylistId();
        if (!playlistId) return;
        void this.channelVisibilityService.hideChannel(
            playlistId,
            m3uChannelIdentity(channel)
        );
    }

    async removeRecentChannel(channelUrl: string): Promise<void> {
        const playlistId = this.resolvedPlaylistId();
        if (!playlistId) {
            return;
        }

        const updatedPlaylist = await firstValueFrom(
            this.playlistsService.removeFromM3uRecentlyViewed(
                playlistId,
                channelUrl
            )
        );

        this.store.dispatch(
            PlaylistActions.updatePlaylistMeta({
                persist: false,
                playlist: {
                    _id: playlistId,
                    recentlyViewed: updatedPlaylist?.recentlyViewed ?? [],
                } as PlaylistMeta,
            }) as any
        );
    }

    onSidebarWidthRequested(width: number): void {
        this.sidebarWidthRequested.emit(width);
    }

    onSidebarWidthRequestEnded(width: number): void {
        this.sidebarWidthRequestEnded.emit(width);
    }
}
