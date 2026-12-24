import {
    ChannelContextMenuComponent,
    ChannelScrollFocusDirective,
    type FavoriteFolderMenuAction,
} from '@iptvnator/ui/components';
import {
    CdkVirtualScrollViewport,
    ScrollingModule,
} from '@angular/cdk/scrolling';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    computed,
    effect,
    inject,
    input,
    OnDestroy,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { EMPTY, fromEvent, merge, of, Subscription } from 'rxjs';
import {
    catchError,
    debounceTime,
    filter,
    map,
    switchMap,
    tap,
} from 'rxjs/operators';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';
import { FavoriteFolderDialogs } from '@iptvnator/portal/shared/ui';
import {
    foldSearchText,
    buildXtreamEpgMappingKey,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    playlistDisplayLabel,
    XtreamCategory,
    XtreamItem,
    NameSortMode,
    sortByName,
} from '@iptvnator/shared/interfaces';
import {
    ChannelListItemComponent,
    ChannelListSkeletonComponent,
    EpgMappingDialogComponent,
    ChannelDetailsDialogComponent,
    ChannelStreamUrlCopier,
    maskXtreamLivePassword,
    toPortalChannelDetails,
} from '@iptvnator/ui/components';
import {
    buildXtreamCollectionUid,
    createLogger,
    getXtreamCatchupDays,
    isXtreamCatchupAvailable,
} from '@iptvnator/portal/shared/util';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import {
    createXtreamChannelIdentifier,
    EpgQueueService,
} from '@iptvnator/portal/xtream/data-access';
import { EpgChannelLogoService } from '@iptvnator/epg/data-access';
import { FavoritesService } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    epgProgramProgressPercent,
    hasEpgProgramEnded,
    pickAiringOrUpcomingEpgItem,
    pickEpgPreviewItem,
    toSharedEpgProgram,
} from './epg-preview-program';
import { EpgRefillLimiter } from './epg-refill-limiter.service';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from './epg-refresh-coordinator.service';
import { XtreamFavoriteMarksService } from './xtream-favorite-marks.service';
import { StateViewComponent } from '@iptvnator/ui/state';
import { smoothScrollBehavior } from '@iptvnator/ui/motion';

export interface XtreamChannelListItem {
    readonly category_id?: string | number;
    readonly id?: string | number;
    readonly name?: string;
    readonly poster_url?: string;
    readonly stream_icon?: string;
    readonly title?: string;
    readonly type?: 'live' | 'movie' | 'series' | 'vod';
    readonly xtream_id: number;
    readonly epg_channel_id?: string | null;
    readonly tv_archive?: number | null;
    readonly tv_archive_duration?: number | string | null;
}

interface XtreamCategoryLike {
    readonly category_id?: string | number;
    readonly id?: string | number;
}

@Component({
    selector: 'app-portal-channels-list',
    templateUrl: './portal-channels-list.component.html',
    styleUrls: ['./portal-channels-list.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        StateViewComponent,
        ChannelContextMenuComponent,
        ChannelScrollFocusDirective,
        ChannelListItemComponent,
        ChannelListSkeletonComponent,
        MatButtonModule,
        MatIcon,
        ScrollingModule,
        TranslatePipe,
    ],
})
export class PortalChannelsListComponent implements OnDestroy {
    readonly playClicked = output<XtreamChannelListItem>();
    readonly playbackRequested = output<XtreamChannelListItem>();
    readonly sortMode = input<NameSortMode>('server');
    readonly channelsOverride = input<XtreamChannelListItem[] | null>(null);
    readonly searchTermInput = input('');
    /**
     * How many rows the list shows now. The layout words its header count
     * ("0 of 40") and its content-area prompt from it.
     */
    readonly visibleCountChange = output<number>();
    /**
     * The host owns the search (the shell's header box): an empty result then
     * names the term and offers to clear it through `clearSearchRequested`.
     */
    readonly searchClearable = input(false);
    readonly clearSearchRequested = output<void>();
    /**
     * The fullscreen channel panel stamps a second instance of this list
     * beside the sidebar's. Only the sidebar's pane may carry the
     * `live-channels` id the category list's ArrowRight/ArrowLeft hand-off
     * targets (`ChannelScrollFocusDirective`); a duplicate id would be
     * invalid and could point that hand-off at the hidden copy.
     */
    readonly fullscreenPanelCopy = input(false);
    readonly revealRequest = input<{
        channelId: number;
        sequence: number;
    } | null>(null);

    readonly xtreamStore = inject(XtreamStore);
    private readonly favoritesService = inject(FavoritesService);
    private readonly favoriteMarks = inject(XtreamFavoriteMarksService);
    private readonly epgQueueService = inject(EpgQueueService);
    private readonly epgLogos = inject(EpgChannelLogoService);
    private readonly route = inject(ActivatedRoute);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly dialog = inject(MatDialog);
    private readonly streamUrlCopier = inject(ChannelStreamUrlCopier);
    private readonly folderStore = inject(FavoriteChannelFoldersService);
    private readonly folderDialogs = inject(FavoriteFolderDialogs);
    readonly showFavoriteFolderMenu = computed(
        () => this.folderStore.folders().length > 0
    );

    readonly channelContextMenu = viewChild.required(
        ChannelContextMenuComponent
    );
    private readonly channelVisibility = inject(ChannelVisibilityService);
    readonly contextMenuChannel = signal<XtreamChannelListItem | null>(null);
    private contextMenuPlaylistId: string | undefined;
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    get supportsEpgMapping(): boolean {
        return this.epgPreferences.enabled() && this.runtime.supportsEpgMapping;
    }
    get channelItemSize(): number {
        return this.supportsProviderEpg ? 68 : 52;
    }
    readonly isSelectedTypeContentLoading =
        this.xtreamStore.selectedTypeContentLoading;
    readonly channels = computed(() => {
        const override = this.channelsOverride();
        if (Array.isArray(override)) {
            return override;
        }

        return this.xtreamStore.selectItemsFromSelectedCategory() as XtreamChannelListItem[];
    });
    readonly sortedChannels = computed(() => {
        const mode = this.sortMode();
        const channels = this.channels();
        return sortByName(channels, mode, (item) => item.title ?? item.name);
    });
    readonly filteredChannels = computed(() => {
        const term = foldSearchText(this.searchTermInput().trim());
        const channels = this.sortedChannels();

        if (!term) {
            return channels;
        }

        return channels.filter((item) =>
            foldSearchText(`${item.title ?? ''} ${item.name ?? ''}`).includes(
                term
            )
        );
    });

    favorites = new Map<string, boolean>();
    favoritesReady = false;
    private readonly favoritePlaylistId$ = toObservable(
        computed(() => this.xtreamStore.currentPlaylist()?.id)
    );
    epgPrograms = new Map<number, EpgProgram>();
    currentProgramsProgress = new Map<number, number>();
    /** The playlist `epgPrograms` was filled for. */
    private previewsPlaylistId: string | null = null;

    /** Leaves the shared refresh tick; called from `ngOnDestroy`. */
    private leaveEpgRefresh?: () => void;

    private readonly epgRefreshCoordinator = inject(EpgRefreshCoordinator);
    private readonly logger = createLogger('XtreamPortalChannelsList');

    /**
     * Shared, not per-instance: a live layout mounts this list more than once
     * (sidebar plus the fullscreen channel panel) over one EPG queue, so a
     * local record would give each copy its own refill allowance.
     */
    private readonly epgRefill = inject(EpgRefillLimiter);

    readonly viewport = viewChild(CdkVirtualScrollViewport);

    private subscriptions = new Subscription();
    private readonly settingsStore = inject(SettingsStore);

    constructor(private cdr: ChangeDetectorRef) {
        effect(() =>
            this.visibleCountChange.emit(this.filteredChannels().length)
        );
        void this.folderStore.load().catch(() => undefined);
        this.watchVisibleRowsForEpg();
        this.subscriptions.add(
            inject(EpgSourceSettingsService).changed$.subscribe(() => {
                this.repickPreviewsForOffsetChange();
            })
        );
        // A changed display offset moves "now" in the provider's clock, so
        // the visible previews are re-picked from the cached EPG. The first
        // run only records the initial value.
        let appliedOffsetMinutes: number | null = null;
        effect(() => {
            const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
            if (appliedOffsetMinutes === offsetMinutes) {
                return;
            }
            const isInitial = appliedOffsetMinutes === null;
            appliedOffsetMinutes = offsetMinutes;
            if (isInitial) {
                return;
            }
            untracked(() => this.repickPreviewsForOffsetChange());
        });

        let appliedReveal = -1;
        // A filtered-out viewport is recreated on reveal. CDK attaches its
        // scroll strategy in a microtask after rendering; align on the next
        // frame so scrollToIndex cannot silently run before that attachment.
        afterRenderEffect((onCleanup) => {
            const request = this.revealRequest();
            const viewport = this.viewport();
            const channels = this.filteredChannels();
            if (!request || !viewport || appliedReveal === request.sequence)
                return;
            const index = channels.findIndex(
                (item) => item.xtream_id === request.channelId
            );
            if (index < 0) return;
            const frame = requestAnimationFrame(() => {
                if (
                    this.revealRequest()?.sequence !== request.sequence ||
                    this.viewport() !== viewport
                )
                    return;
                appliedReveal = request.sequence;
                viewport.checkViewportSize();
                viewport.scrollToIndex(index, 'auto');
                viewport.elementRef.nativeElement.focus({
                    preventScroll: true,
                });
            });
            onCleanup(() => cancelAnimationFrame(frame));
        });

        const selectedChannelId = computed(() =>
            Number(
                (
                    this.xtreamStore.selectedItem() as XtreamChannelListItem | null
                )?.xtream_id
            )
        );
        effect(() => {
            const selectedId = selectedChannelId();
            const viewport = this.viewport();

            if (!viewport || !Number.isFinite(selectedId) || selectedId <= 0) {
                return;
            }

            const filteredChannels = untracked(() => this.filteredChannels());
            const selectedIndex = filteredChannels.findIndex(
                (item) => Number(item.xtream_id) === selectedId
            );
            if (selectedIndex < 0) {
                return;
            }

            const top = viewport.measureScrollOffset();
            const rowTop = selectedIndex * this.channelItemSize;
            if (
                rowTop >= top &&
                rowTop + this.channelItemSize <=
                    top + viewport.getViewportSize()
            ) {
                // Even a smooth scroll to the current offset can cancel the
                // user's first keyboard scroll after a pointer selection.
                return;
            }
            viewport.scrollToIndex(selectedIndex, smoothScrollBehavior());
        });

        effect(() => {
            if (!this.supportsProviderEpg) {
                return;
            }

            const selectedItem = this.xtreamStore.selectedItem();
            const epgItems = this.xtreamStore.epgItems();

            if (!selectedItem?.xtream_id || epgItems.length === 0) {
                return;
            }

            // Same rule as a queue result: selecting a row must not walk it
            // back when the provider's guide holds only finished programmes.
            const program = this.pickProgramFor(
                selectedItem.xtream_id,
                epgItems
            );
            if (!program) return;

            this.applyProgram(selectedItem.xtream_id, program);
        });
    }

    trackBy(_index: number, item: XtreamChannelListItem | XtreamItem) {
        return item.xtream_id;
    }

    protected readonly isCatchupAvailable = isXtreamCatchupAvailable;
    protected readonly catchupDays = getXtreamCatchupDays;

    ngOnInit(): void {
        const { categoryId } = this.route.snapshot.params;
        if (categoryId && !this.channelsOverride())
            this.xtreamStore.setSelectedCategory(Number(categoryId));

        this.subscriptions.add(
            this.favoritePlaylistId$
                .pipe(
                    switchMap((playlistId) => {
                        this.retireFavoriteMarks();
                        if (!playlistId) return EMPTY;
                        return merge(
                            of(null),
                            fromEvent(window, 'iptvnator-favorites-changed'),
                            fromEvent(
                                window,
                                'iptvnator-profile-switched'
                            ).pipe(tap(() => this.retireFavoriteMarks())),
                            this.favoriteMarks.changes$.pipe(
                                filter(
                                    (change) => change.playlistId === playlistId
                                )
                            )
                        ).pipe(
                            switchMap((change) => {
                                // Acknowledged marks supersede reads independently of subscriber order.
                                if (
                                    change &&
                                    'isFavorite' in change &&
                                    this.favoritesReady
                                )
                                    return of({ mark: change });
                                return this.favoritesService
                                    .getFavorites(playlistId)
                                    .pipe(
                                        map((favorites) => ({ favorites })),
                                        catchError(() => EMPTY)
                                    );
                            })
                        );
                    })
                )
                .subscribe((result) => {
                    if ('mark' in result) {
                        const change = result.mark;
                        if (change.isFavorite)
                            this.favorites.set(change.key, true);
                        else this.favorites.delete(change.key);
                    } else {
                        this.favoritesReady = true;
                        this.favorites.clear();
                        result.favorites.forEach((fav) =>
                            this.favorites.set(
                                this.getFavoriteKey(fav.xtream_id, fav.type),
                                true
                            )
                        );
                    }
                    this.cdr.markForCheck();
                })
        );

        if (this.runtime.supportsProviderEpg) {
            this.subscriptions.add(
                this.epgQueueService.epgResult$.subscribe((result) => {
                    if (!this.supportsProviderEpg) return;
                    // A late answer for the playlist shown before: stream
                    // ids repeat across accounts.
                    const playlist = this.xtreamStore.currentPlaylist();
                    if (
                        playlist &&
                        !this.epgQueueService.isResultFor(
                            result,
                            xtreamCredentialsOf(playlist)
                        )
                    )
                        return;
                    const { streamId, items } = result;
                    // The earliest-item fallback belongs to a row that has
                    // nothing to show yet. Once a row holds a programme,
                    // only one on air or upcoming may replace it: a refill
                    // answered with the same finished window would
                    // otherwise walk the row back to an older programme,
                    // the very thing the refresh exists to prevent (#767).
                    const program = this.pickProgramFor(streamId, items);
                    if (program) this.applyProgram(streamId, program);
                })
            );

            // Nothing else re-evaluates the shown "current program" as
            // wall-clock time passes (#767): applyProgram() only runs on
            // scroll-into-view, a new EPG result, or an offset change. The
            // tick is shared with every other mounted list so their requests
            // merge instead of cancelling one another.
            this.leaveEpgRefresh = this.epgRefreshCoordinator.register(() =>
                this.collectEpgRefresh()
            );
        }
    }

    /**
     * Loads the EPG of the rows on screen whenever they change. Follows the
     * CURRENT viewport: it is recreated each time the list leaves the DOM
     * (loading skeleton, a search without results), so a subscription to
     * the first one would go deaf, or never start when the list opened
     * while loading. And a new category, search or sort can keep the same
     * index range, which `renderedRangeStream` does not re-emit, so the
     * list itself is watched too.
     */
    private watchVisibleRowsForEpg(): void {
        this.subscriptions.add(
            merge(
                toObservable(this.viewport).pipe(
                    switchMap(
                        (viewport) => viewport?.renderedRangeStream ?? EMPTY
                    )
                ),
                toObservable(this.filteredChannels)
            )
                .pipe(debounceTime(300))
                .subscribe(() => {
                    if (
                        this.xtreamStore.selectedContentType() !== 'live' ||
                        !this.viewport()
                    ) {
                        return;
                    }
                    const visible = this.visibleChannelsNow();
                    // Guide logos follow the same rows: cached per XMLTV id,
                    // so a scroll back costs nothing.
                    this.epgLogos.requestFor(
                        visible.map((item) => ({
                            logo: this.providerLogo(item),
                            epgId: item.epg_channel_id,
                        })),
                        this.preferEpgLogos()
                    );
                    if (!this.runtime.supportsProviderEpg) return;
                    this.loadEpgForVisibleChannels(visible);
                })
        );
    }

    private readonly preferEpgLogos = computed(
        () => this.settingsStore.preferEpgChannelLogos?.() ?? false
    );

    private providerLogo(item: XtreamChannelListItem): string {
        return item.stream_icon?.trim() || item.poster_url?.trim() || '';
    }

    /** Provider logo, or the XMLTV `<icon>` per `preferEpgChannelLogos`. */
    logoFor(item: XtreamChannelListItem): string {
        return this.epgLogos.logoFor(
            this.providerLogo(item),
            item.epg_channel_id,
            this.preferEpgLogos()
        );
    }

    /**
     * The rows actually on screen now, read from the viewport rather than
     * remembered. `renderedRangeStream` only emits when the index RANGE
     * changes, so a new category, search term or sort order leaves a snapshot
     * holding the previous list's rows; and a search with no results destroys
     * the viewport altogether, where a snapshot would keep naming rows that
     * are gone. Empty means nothing is on screen, which is the honest answer.
     */
    private visibleChannelsNow(): XtreamChannelListItem[] {
        const range = this.viewport()?.getRenderedRange();
        return range
            ? this.filteredChannels().slice(range.start, range.end)
            : [];
    }

    /** Rows on screen, or a head of the list while nothing is rendered. */
    private channelsToPreview(): XtreamChannelListItem[] {
        const visible = this.visibleChannelsNow();
        return visible.length ? visible : this.filteredChannels().slice(0, 50);
    }

    /**
     * The programme to show for `streamId`. A row with nothing yet may take
     * the earliest known item so it is not blank; a row that already holds one
     * accepts only an airing or upcoming programme, or a guide that has run
     * out would walk it backwards (#767).
     */
    private pickProgramFor(streamId: number, items: EpgItem[]): EpgItem | null {
        const now = this.epgClockMs();
        return this.epgPrograms.has(streamId)
            ? pickAiringOrUpcomingEpgItem(items, now)
            : pickEpgPreviewItem(items, now);
    }

    /** Wall-clock now in the provider's EPG clock (`epg-display-offset.util.ts`). */
    private epgClockMs(): number {
        return epgProviderClockMs(
            Date.now(),
            this.settingsStore.resolvedEpgOffsetMinutes()
        );
    }

    /**
     * Drop the previews on screen when the list now shows another playlist.
     * Stream ids repeat across providers, so a kept preview would both show
     * the other playlist's programme and keep the row from being requested.
     */
    private retirePreviewsOfOtherPlaylist(playlistId: string): void {
        if (this.previewsPlaylistId === playlistId) return;
        this.previewsPlaylistId = playlistId;
        this.epgPrograms.clear();
        this.currentProgramsProgress.clear();
        // OnPush: the rows must drop it even if no replacement arrives.
        this.cdr.markForCheck();
    }

    private repickPreviewsForOffsetChange(): void {
        this.epgPrograms.clear();
        this.currentProgramsProgress.clear();
        this.loadEpgForVisibleChannels(this.channelsToPreview());
        this.cdr.markForCheck();
    }

    private loadEpgForVisibleChannels(channels: XtreamChannelListItem[]): void {
        if (!this.supportsProviderEpg) {
            return;
        }

        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return;
        this.retirePreviewsOfOtherPlaylist(playlist.id);
        // The queue is shared: only this account's cached previews apply.
        const credentials = xtreamCredentialsOf(playlist);

        const uncachedChannels: XtreamChannelListItem[] = [];

        // Apply cached results immediately
        for (const channel of channels) {
            const cached = this.epgQueueService.getCached(
                channel.xtream_id,
                credentials
            );
            if (cached !== null) {
                const previewProgram = pickEpgPreviewItem(
                    cached,
                    this.epgClockMs()
                );
                if (
                    previewProgram &&
                    !this.epgPrograms.has(channel.xtream_id)
                ) {
                    this.applyProgram(channel.xtream_id, previewProgram);
                }

                continue;
            }

            if (!this.epgPrograms.has(channel.xtream_id)) {
                uncachedChannels.push(channel);
            }
        }

        this.requestEpgFor(uncachedChannels, channels);
    }

    /**
     * Advances the programme shown under the rows on screen as wall-clock
     * time passes (#767) — nothing else re-evaluates it, so a row stayed
     * pinned to a finished programme until the category was left and
     * re-entered.
     *
     * A programme that is still on air only has its progress bar moved: no
     * cache read, no request. Once it ends the row is re-picked from the
     * queue's cache, and a cache holding nothing on air or upcoming is
     * dropped so the next fetch can refill it. A finished programme is never
     * re-applied — it would keep presenting itself as current, and the
     * earliest-item fallback used for a first paint could even move the row
     * backwards. What is on screen stays there until a replacement arrives,
     * so a refreshing row never blanks out.
     *
     * Deciding all this costs nothing but local state, so every mounted list
     * does it for itself; what it cannot do alone is ASK, which is why the
     * rows to fetch are handed back to the coordinator to merge.
     */
    private collectEpgRefresh(): EpgRefreshContribution | null {
        const channels = this.visibleChannelsNow();
        if (!this.supportsProviderEpg || channels.length === 0) return null;

        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) return null;
        this.retirePreviewsOfOtherPlaylist(playlist.id);
        const credentials = xtreamCredentialsOf(playlist);

        const now = this.epgClockMs();
        const wallClockNow = Date.now();
        const staleChannels: XtreamChannelListItem[] = [];
        let movedProgress = false;

        for (const channel of channels) {
            const streamId = channel.xtream_id;
            const shown = this.epgPrograms.get(streamId);
            if (shown && !hasEpgProgramEnded(shown, now)) {
                this.updateProgramProgress(streamId, shown);
                movedProgress = true;
                continue;
            }

            const cached = this.epgQueueService.getCached(
                streamId,
                credentials
            );
            if (cached === null) {
                staleChannels.push(channel);
                continue;
            }

            const replacement = pickAiringOrUpcomingEpgItem(cached, now);
            if (replacement) {
                this.applyProgram(streamId, replacement);
                continue;
            }

            if (cached.length === 0) {
                // The provider has nothing for this channel and said so; that
                // empty answer is cached on purpose, and asking again before
                // it expires would put one request per EPG-less visible row
                // on the wire every minute.
                continue;
            }

            if (!this.epgRefill.claim(playlist.id, streamId, wallClockNow)) {
                continue;
            }

            // Every cached programme has ended. The entry stays valid for
            // minutes and the queue skips a stream that still has one, so it
            // has to go before the refill below can reach the provider.
            this.epgQueueService.invalidate(streamId);
            staleChannels.push(channel);
        }

        this.epgRefill.forgetExpired(wallClockNow);
        // A replaced row already rendered through applyProgram(); this is for
        // the progress bars that advanced without one.
        if (movedProgress) this.cdr.markForCheck();

        if (staleChannels.length === 0) {
            return null;
        }

        return {
            playlistId: playlist.id,
            credentials,
            // The whole slice, not just what is being fetched: the queue drops
            // anything outside the visible set it was last handed.
            visibleStreamIds: channels.map((channel) => channel.xtream_id),
            staleEntries: staleChannels.map((channel) =>
                epgQueueEntryFor(channel, playlist.id)
            ),
        };
    }

    /**
     * Queues EPG for `channels`. `visibleChannels` is the full viewport slice:
     * the queue drops anything outside the visible set it was last handed, so
     * passing only the subset being fetched would strand entries queued for
     * the other rows on screen.
     */
    private requestEpgFor(
        channels: XtreamChannelListItem[],
        visibleChannels: XtreamChannelListItem[]
    ): void {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist || channels.length === 0) return;

        this.epgQueueService
            .enqueue(
                channels.map((channel) =>
                    epgQueueEntryFor(channel, playlist.id)
                ),
                new Set(visibleChannels.map((channel) => channel.xtream_id)),
                xtreamCredentialsOf(playlist)
            )
            .catch((error) => {
                // An Xtream failure carries the stream URL, which is built out
                // of the username and password.
                this.logger.warn('EPG enqueue failed', error);
            });
    }

    private updateProgramProgress(streamId: number, program: EpgProgram) {
        const progress = epgProgramProgressPercent(program, this.epgClockMs());
        if (progress === null) {
            this.currentProgramsProgress.delete(streamId);
            return;
        }

        this.currentProgramsProgress.set(streamId, progress);
    }

    isSelected(item: XtreamCategory | XtreamCategoryLike): boolean {
        const selectedCategory = this.xtreamStore.selectedCategoryId();
        const itemId = Number(item.category_id ?? item.id);
        return selectedCategory !== null && selectedCategory === itemId;
    }

    private retireFavoriteMarks(): void {
        this.favorites.clear();
        this.favoritesReady = false;
        this.cdr.markForCheck();
    }

    toggleFavorite(event: Event, item: XtreamChannelListItem) {
        event.stopPropagation();
        if (!this.favoritesReady) return;
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) {
            return;
        }

        const favoriteKey = this.favoriteKeyFor(item);
        const contentType = this.getContentTypeForItem(item);

        this.xtreamStore
            .toggleFavorite(item.xtream_id, playlistId, contentType)
            .then((result) => {
                if (result === undefined) return;
                if (this.xtreamStore.currentPlaylist()?.id === playlistId) {
                    if (result) {
                        this.favorites.set(favoriteKey, true);
                    } else {
                        this.favorites.delete(favoriteKey);
                    }
                    this.cdr.detectChanges();
                }
                this.favoriteMarks.notify({
                    playlistId,
                    key: favoriteKey,
                    isFavorite: result,
                });
            });
    }

    favoriteKeyFor(item: XtreamChannelListItem): string {
        return this.getFavoriteKey(
            item.xtream_id,
            item.type ?? this.xtreamStore.selectedContentType()
        );
    }

    private getFavoriteKey(
        xtreamId: number,
        type?: 'live' | 'movie' | 'series' | 'vod'
    ): string {
        return `${this.normalizeContentType(type)}:${xtreamId}`;
    }

    protected getContentTypeForItem(
        item: XtreamChannelListItem
    ): 'live' | 'movie' | 'series' {
        return this.normalizeContentType(
            item.type ?? this.xtreamStore.selectedContentType()
        );
    }

    private normalizeContentType(
        type?: 'live' | 'movie' | 'series' | 'vod'
    ): 'live' | 'movie' | 'series' {
        if (type === 'movie' || type === 'vod') {
            return 'movie';
        }

        if (type === 'series') {
            return 'series';
        }

        return 'live';
    }

    ngOnDestroy(): void {
        this.subscriptions.unsubscribe();
        this.leaveEpgRefresh?.();
    }

    private applyProgram(streamId: number, program: EpgItem): void {
        const shownProgram = toSharedEpgProgram(program);
        this.epgPrograms.set(streamId, shownProgram);
        this.updateProgramProgress(streamId, shownProgram);
        if (!hasEpgProgramEnded(shownProgram, this.epgClockMs())) {
            // A programme that has not run out proves the guide is flowing,
            // so the next gap on this row may be refilled straight away.
            const { id } = this.xtreamStore.currentPlaylist() ?? {};
            this.epgRefill.release(id, streamId);
        }
        this.cdr.detectChanges();
    }

    // ── Context menu ────────────────────────────────────────────

    onChannelContextMenu(
        channel: XtreamChannelListItem,
        event: MouseEvent
    ): void {
        this.contextMenuChannel.set(channel);
        this.contextMenuPlaylistId = this.xtreamStore.currentPlaylist()?.id;
        this.channelContextMenu().open(event);
    }

    favoriteFolderMenuAction(): FavoriteFolderMenuAction | null {
        const channel = this.contextMenuChannel();
        if (
            !this.favoritesReady ||
            !this.showFavoriteFolderMenu() ||
            !channel ||
            this.getContentTypeForItem(channel) !== 'live' ||
            !this.contextMenuPlaylistId ||
            this.xtreamStore.currentPlaylist()?.id !==
                this.contextMenuPlaylistId
        )
            return null;

        return this.favorites.has(this.favoriteKeyFor(channel))
            ? 'move'
            : 'add';
    }

    async openFavoriteFolderMenu(
        action: FavoriteFolderMenuAction
    ): Promise<void> {
        const channel = this.contextMenuChannel();
        const playlist = this.xtreamStore.currentPlaylist();
        if (!channel || !playlist || this.favoriteFolderMenuAction() !== action)
            return;

        const changed = await this.folderDialogs.move(
            [
                {
                    uid: buildXtreamCollectionUid(
                        playlist.id,
                        'live',
                        channel.xtream_id
                    ),
                    sourceType: 'xtream',
                    contentType: 'live',
                    playlistId: playlist.id,
                    playlistName: playlistDisplayLabel(playlist.name, 'Xtream'),
                    name: channel.title || channel.name || '',
                    xtreamId: channel.xtream_id,
                    logo: channel.stream_icon ?? channel.poster_url,
                },
            ],
            { add: action === 'add' }
        );
        if (changed && action === 'add')
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
    }

    /** Details and the stream address are for live rows; the list also shows titles. */
    protected contextMenuIsLive(): boolean {
        const channel = this.contextMenuChannel();
        return !!channel && this.getContentTypeForItem(channel) === 'live';
    }

    canHideChannel(): boolean {
        return this.contextMenuIsLive();
    }

    copyStreamUrl(): void {
        const channel = this.contextMenuChannel();
        void this.streamUrlCopier.copy(
            channel && this.liveStreamUrlOf(channel)
        );
    }

    openChannelDetails(): void {
        const channel = this.contextMenuChannel();
        if (!channel) return;

        const streamUrl = this.liveStreamUrlOf(channel);
        ChannelDetailsDialogComponent.openForPortal(
            this.dialog,
            toPortalChannelDetails({
                id: channel.xtream_id,
                name: channel.title || channel.name || '',
                logo: channel.stream_icon ?? channel.poster_url,
                category: this.xtreamStore.getSelectedCategory()?.name,
                epgId: channel.epg_channel_id,
                streamUrl,
                shownStreamUrl: maskXtreamLivePassword(streamUrl),
                archiveDays: isXtreamCatchupAvailable(channel)
                    ? getXtreamCatchupDays(channel)
                    : 0,
            })
        );
    }

    private liveStreamUrlOf(channel: XtreamChannelListItem): string {
        return this.xtreamStore.constructStreamUrl(channel, undefined, false);
    }

    hideChannel(): void {
        const channel = this.contextMenuChannel();
        const playlistId = this.contextMenuPlaylistId;
        if (!channel || !playlistId) return;
        void this.channelVisibility.hideChannel(
            playlistId,
            createXtreamChannelIdentifier(this.xtreamStore.liveCategories())(
                channel
            )
        );
    }

    openEpgMapping(): void {
        const channel = this.contextMenuChannel();
        if (!channel) {
            return;
        }

        this.channelContextMenu().close();
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const xtreamId = channel.xtream_id ?? channel.id;
        if (!playlistId || xtreamId == null) {
            return;
        }

        const channelKey = buildXtreamEpgMappingKey(playlistId, xtreamId);
        void this.openEpgMappingDialog(
            channelKey,
            channel,
            xtreamId,
            playlistId
        );
    }

    private async openEpgMappingDialog(
        channelKey: string,
        channel: XtreamChannelListItem,
        streamId: number,
        playlistId: string
    ): Promise<void> {
        const mappingBefore = await this.readEpgMapping(channelKey);

        EpgMappingDialogComponent.open(this.dialog, {
            channelKey,
            channelName: channel.title ?? channel.name ?? String(streamId),
            playlistId,
        })
            .afterClosed()
            .subscribe(async () => {
                const mappingAfter = await this.readEpgMapping(channelKey);
                if (mappingAfter === mappingBefore) {
                    return;
                }
                // The mapping changed (saved or removed) — drop the cached
                // preview/resolution and refetch so the row updates now
                // instead of after the 5-minute TTL or the next scroll.
                this.epgQueueService.invalidate(streamId);
                this.epgPrograms.delete(streamId);
                this.currentProgramsProgress.delete(streamId);
                this.cdr.markForCheck();
                this.loadEpgForVisibleChannels(this.channelsToPreview());
            });
    }

    /** Read the current mapped EPG channel id, or null (PWA / no mapping). */
    private async readEpgMapping(channelKey: string): Promise<string | null> {
        if (!this.supportsEpgMapping) {
            return null;
        }
        const bridge = (
            window as unknown as {
                electron?: {
                    getEpgMapping?: (
                        key: string
                    ) => Promise<{ epgChannelId?: string } | null>;
                };
            }
        ).electron;
        try {
            const mapping = await bridge?.getEpgMapping?.(channelKey);
            return mapping?.epgChannelId?.trim() || null;
        } catch {
            return null;
        }
    }
}
