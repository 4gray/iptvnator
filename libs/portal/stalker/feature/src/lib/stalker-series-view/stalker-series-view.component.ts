import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import {
    Component,
    OnDestroy,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    ChangeDetectionStrategy,
    viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { NotificationService } from '@iptvnator/services/notifications';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { withEpisodeTitleFallback } from './stalker-series-episode-titles';
import { FavoritesButtonComponent } from '../stalker-favorites-button/stalker-favorites-button.component';
import {
    findStalkerResumeLazySeason,
    resolveStalkerResumeEpisode,
    StalkerResumeSeasonHydration,
    stalkerSeriesResumeKey,
} from './stalker-series-resume';
import {
    exploreTargetFromMatch,
    injectExploreMenuEntry,
    SeriesDetailTagsComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionSkeletonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    PortalDetailShellComponent,
    SeasonContainerComponent,
    SeasonContainerPlaybackToggleRequest,
    SeasonContainerSeasonPlaybackToggleRequest,
    SeasonContainerSeriesPlaybackToggleRequest,
    SimilarRailComponent,
    VodMoreMenuComponent,
    scrollToCastCrewRow,
} from '@iptvnator/ui/components';
import {
    ExternalPlayerName,
    ExternalPlayerSession,
    PlaybackPositionData,
    PlaybackPositionUpdate,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    TmdbEnrichedCastMember,
    XtreamSerieEpisode,
    pickSeasonMarkedTitle,
    seriesStatusLabelKey,
} from '@iptvnator/shared/interfaces';
import {
    isLiveExternalPlayerSession,
    replaceOwnedExternalSession,
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYER,
    createLogger,
    createInlinePlaybackPositionWriter,
    consumeStalkerReturnMarker,
    createDiscoverFacetNavigation,
    resolveStalkerBackNavigation,
} from '@iptvnator/portal/shared/util';
import {
    getVodSeasonLoadStates,
    getVodSeriesSeasonKey,
    isVodSeasonHydrationPending,
    isVodSeriesItem,
    mapRegularSeriesEpisodes,
    mapRegularSeriesSeasons,
    mapVodSeriesEpisodes,
    mapVodSeriesSeasonsToVm,
    StalkerMappedEpisode,
    StalkerSeriesSeasonVm,
    VodSeriesSeasonVm,
    normalizeStalkerEntityId,
    normalizeStalkerVodDetailsItem,
    StalkerSelectedVodItem,
    StalkerEpisodeResolver,
    StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    AutoplayStreakService,
    buildUpNextRailItems,
    getSeriesEpisodeMetadata,
    getSeriesPlaybackNavigation,
    type PlaybackFallbackRequest,
    PortalInlinePlayerComponent,
    PortalInlineSkipEpisodeDirective,
    type SeriesPlaybackEpisodeState,
    type UpNextRailItem,
} from '@iptvnator/ui/playback';
import {
    PlaybackPositionRuntimeBridgeService,
    SettingsStore,
} from '@iptvnator/services';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
} from '@iptvnator/services/cross-portal-similar';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    TmdbEnrichmentService,
    type TmdbMatchContext,
} from '@iptvnator/shared/tmdb-runtime';
import { StalkerSeriesTmdbSeasonsService } from './stalker-series-tmdb-seasons.service';
import { StalkerSeriesHeroPresenter } from './stalker-series-hero.presenter';
import { StalkerSeriesLaunchQueue } from './stalker-series-launch-queue';
import { StalkerSeriesMenuService } from './stalker-series-menu.service';
import {
    getStalkerSeriesQuickStartButton,
    type StalkerQuickStartButton,
} from './stalker-series-quick-start';
import { toStalkerSeriesId } from './stalker-series-id';
import { StalkerSeriesPositionsService } from './stalker-series-positions.service';
import { StalkerSeriesWatchToggleService } from './stalker-series-watch-toggle.service';
import { StalkerVodSeasonEpisodeLoader } from './stalker-vod-season-episode-loader';
import { injectStalkerSeriesResumeTarget } from './stalker-series-mini-player-resume';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import {
    createStalkerSeriesDownloadAdapter,
    STALKER_SERIES_DOWNLOAD_MODES,
} from './stalker-series-download.adapter';
import {
    captureStalkerEpisodePlaybackSessionIdentity,
    resolveSelectedStalkerEpisodeState,
    resolveStalkerEpisodeStateByIdentity,
    resolveStalkerEpisodeStateByStructuralIdentity,
    toStalkerEpisodePlaybackStructuralIdentity,
    type StalkerEpisodePlaybackSessionIdentity,
    type StalkerEpisodePlaybackStructuralIdentity,
} from './stalker-episode-playback-session-key';

interface StalkerSeriesPlaybackRequestContext {
    readonly requireProfile: () => void;
    readonly generation: number;
    readonly usesEmbeddedPlayer: boolean;
    readonly identity: StalkerEpisodePlaybackSessionIdentity | null;
}

/**
 * Component for displaying series/episodes for Stalker portal content.
 * Supports three modes:
 * 1. Regular series (type=series): Fetches seasons from API via serialSeasonsResource
 * 2. VOD with embedded series (vclub): Uses the series array from the vodWithSeries input
 * 3. VOD series (Ministra is_series=1): Fetches seasons/episodes using movie_id and season_id
 */
@Component({
    selector: 'app-stalker-series-view',
    templateUrl: './stalker-series-view.component.html',
    styleUrls: ['../styles/detail-view.scss'],
    imports: [
        FavoritesButtonComponent,
        SeriesDetailTagsComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionSkeletonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailMetaTemplateDirective,
        DetailTagsTemplateDirective,
        PortalDetailShellComponent,
        SimilarRailComponent,
        VodMoreMenuComponent,
        PortalInlinePlayerComponent,
        PortalInlineSkipEpisodeDirective,
        TranslatePipe,
        SeasonContainerComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        StalkerSeriesTmdbSeasonsService,
        StalkerSeriesHeroPresenter,
        StalkerSeriesMenuService,
        StalkerSeriesPositionsService,
        StalkerSeriesWatchToggleService,
    ],
})
export class StalkerSeriesViewComponent implements OnDestroy {
    readonly stalkerStore = inject(StalkerStore);
    private readonly settingsStore = inject(SettingsStore);
    private readonly autoplayStreak = inject(AutoplayStreakService);
    readonly heroPresenter = inject(StalkerSeriesHeroPresenter);
    readonly menu = inject(StalkerSeriesMenuService);
    private readonly episodeResolver = inject(StalkerEpisodeResolver);
    private readonly seasonContainerRef =
        viewChild<SeasonContainerComponent>('seasonContainer');
    private readonly positions = inject(StalkerSeriesPositionsService);
    private readonly watchToggle = inject(StalkerSeriesWatchToggleService);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly router = inject(Router);
    private readonly location = inject(Location);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly playbackPositionBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );
    private readonly notifications = inject(NotificationService);
    private readonly translateService = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    readonly backClicked = output<void>();
    private readonly logger = createLogger('StalkerSeriesView');
    readonly inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    readonly episodePlaybackPositions = this.positions.episodePlaybackPositions;
    private readonly seriesResumeTarget = injectStalkerSeriesResumeTarget();
    private readonly miniPlayer = inject(MiniPlayerService);
    private consumedSeriesResumeKey: string | null = null;
    private readonly seriesResumeSeasonHydration =
        new StalkerResumeSeasonHydration();
    private seriesPlaybackRequestGeneration = 0;
    private currentSeriesPlaybackOwnerKey = '';
    private readonly inlinePlaybackEpisodeIdentity =
        signal<StalkerEpisodePlaybackStructuralIdentity | null>(null);
    /** Shared writer with the resume latch (see Stalker VOD playback). */
    private readonly positionWriter = createInlinePlaybackPositionWriter({
        playback: this.inlinePlayback,
        save: (playlistId, position) =>
            void this.positions
                .persistSeriesPosition(playlistId, position)
                .catch((error: unknown) => {
                    this.logger.error(
                        'Failed to persist inline series position',
                        error
                    );
                }),
    });
    private unsubscribePositionUpdates: (() => void) | null = null;
    readonly openingEpisodeId = signal<number | null>(null);
    readonly activeEpisodeId = signal<number | null>(null);
    /** The latest start owns playback while superseded stream lookups settle. */
    private readonly pendingStart = signal<{
        seriesKey: string;
        generation: number;
    } | null>(null);
    /** Episode choices made while a forced MPV/VLC launch is mid-flight. */
    private readonly launchQueue = new StalkerSeriesLaunchQueue();
    /** `playlist:series` of the series on screen; provider ids collide across playlists. */
    readonly currentSeriesKey = computed(
        () =>
            `${this.stalkerStore.currentPlaylist()?._id ?? ''}:${this.displayItem()?.id ?? ''}`
    );
    /** A start of the series on screen that has not settled. */
    readonly startPending = computed(
        () => this.pendingStart()?.seriesKey === this.currentSeriesKey()
    );
    readonly seasonWatchBatchRunning = this.watchToggle.seasonWatchBatchRunning;

    /**
     * Optional input for VOD items with embedded series array (vclub mode)
     * When provided, uses this instead of fetching seasons from API
     */
    readonly vodWithSeries = input<StalkerVodSource | null>(null);
    readonly providerOnly = input(false);

    readonly selectedItem = this.stalkerStore.selectedItem;
    readonly tmdbMatch = computed<TmdbMatchContext | null>(() => {
        const item = this.displayItem();
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        if (!item?.id || !playlistId) return null;
        return {
            identity: {
                provider: 'stalker',
                catalog:
                    this.stalkerStore.selectedContentType() === 'series'
                        ? 'series'
                        : 'vod',
                playlistId,
                mediaType: 'tv',
                itemId: String(item.id),
            },
            title: item.info.name,
            tmdbId: item.info.tmdb_id,
        };
    });

    /** Settings → Labs → Explore: "Explore connections" in the menu. */
    readonly explore = injectExploreMenuEntry(() =>
        exploreTargetFromMatch(this.tmdbMatch())
    );
    private readonly tmdbSeasons = inject(StalkerSeriesTmdbSeasonsService);
    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);

    /** Maps the status token to its translated label key */
    readonly seriesStatusLabelKey = seriesStatusLabelKey;

    /**
     * TMDB recommendations found in the user's Xtream portals (batched DB
     * match, Electron only). The detail host supplies current-portal matches.
     */
    private readonly similarInPortalsMatched = signal<CrossPortalSimilarItem[]>(
        []
    );
    /** Filtered on read: a relock hides matches cached while unlocked. */
    readonly similarInPortals = computed(() =>
        this.crossPortalSimilar.visible(this.similarInPortalsMatched())
    );
    private readonly loadSimilarInPortals = effect(() => {
        const recommendations = this.displayItem()?.info?.tmdb_recommendations;
        untracked(() => {
            this.similarInPortalsMatched.set([]);
            if (
                !recommendations?.length ||
                !this.crossPortalSimilar.isAvailable
            ) {
                return;
            }
            void this.crossPortalSimilar
                .matchRecommendations(recommendations, 'series')
                .then((items) => {
                    if (
                        this.displayItem()?.info?.tmdb_recommendations ===
                        recommendations
                    ) {
                        this.similarInPortalsMatched.set(items);
                    }
                });
        });
    });

    /**
     * Season currently selected in the season container. Deliberately NOT
     * reset on detail-to-detail navigation: the season container keeps its
     * own selection and deduplicates `seasonSelected` emissions, so when
     * two items share the same season-key set (commonly just "1") it never
     * re-emits — a parent-side reset would leave the new item permanently
     * unenriched. Stale-context safety lives in the fetch effect's
     * coherence gates instead (see the constructor).
     */
    private readonly selectedSeasonKey = signal<string | null>(null);

    /**
     * The season the detail container shows. `selectedSeasonKey` is also
     * written by the fullscreen episode picker, whose choice loads another
     * season without changing the detail list; the container's loading and
     * metadata flags must follow the container's own selection.
     */
    private readonly detailSeasonKey = computed(
        () => this.seasonContainerRef()?.selectedSeason() ?? null
    );

    /**
     * True while the episode list itself is on its way: the season list
     * (VOD or regular series) or the detail container's lazy VOD season.
     * The season container shows skeleton rows, the hero a placeholder for
     * Play.
     */
    readonly episodeListLoading = computed(
        () =>
            (this.isVodSeries()
                ? this.isVodSeriesSeasonsLoading()
                : this.isSerialSeasonsLoading()) ||
            this.isCurrentSeasonLoading(this.detailSeasonKey() ?? undefined)
    );

    /**
     * True while TMDB may still fill the selected season's episodes: the
     * show-level match is in flight, or — once matched — that season's
     * fetch has not finished. The season container then keeps rows it would
     * render bare as skeletons. Before the container reports its selection,
     * the lowest season stands in.
     */
    readonly seasonMetadataLoading = computed(() => {
        if (!this.tmdbEnrichment.isEnabled()) {
            return false;
        }
        if (this.stalkerStore.selectedItemTmdbPending()) {
            return true;
        }
        const tmdbId = this.displayItem()?.info?.tmdb_id;
        const seasonKey =
            this.detailSeasonKey() ??
            Object.keys(this.mappedSeasons()).sort(
                (a, b) => Number(a) - Number(b)
            )[0];
        return (
            !!tmdbId &&
            !!seasonKey &&
            !this.tmdbSeasons.isSeasonSettled(tmdbId, seasonKey)
        );
    });

    /** Season descriptions for the season tabs (TMDB overview per season). */
    readonly seasonDescriptions = computed<Record<string, string>>(() =>
        this.tmdbSeasons.descriptions(this.displayItem()?.info?.tmdb_id)
    );

    /** Season posters for the season cover and the fullscreen episode panel. */
    readonly seasonPosters = computed<Record<string, string>>(() =>
        this.tmdbSeasons.posters(this.displayItem()?.info?.tmdb_id)
    );

    /**
     * Track VOD series seasons with their loaded episodes
     */
    readonly vodSeriesSeasons = signal<VodSeriesSeasonVm[]>([]);

    /**
     * Indicates if this is a VOD series item (Ministra is_series=1)
     * Note: is_series can be true, 1, or "1" depending on the source
     */
    readonly isVodSeries = computed(() => {
        return (
            this.stalkerStore.selectedContentType() === 'vod' &&
            isVodSeriesItem(this.displayItem())
        );
    });

    /**
     * Loading state for VOD series seasons
     */
    readonly isVodSeriesSeasonsLoading =
        this.stalkerStore.isVodSeriesSeasonsLoading;

    /**
     * Loading state for regular series seasons
     */
    readonly isSerialSeasonsLoading = this.stalkerStore.isSerialSeasonsLoading;

    private readonly profileSwitched = () => {
        this.seasonContainerRef()?.cancelRandomEpisode();
        this.launchQueue.retire();
        this.closeInlinePlayer();
        this.pendingStart.set(null);
    };

    constructor() {
        window.addEventListener(
            'iptvnator-profile-switched',
            this.profileSwitched
        );
        this.heroPresenter.bind({
            displayItem: this.displayItem,
            quickStart: this.quickStartButton,
            yearLabel: (releaseDate) => this.discover.yearLabel(releaseDate),
            similarInPortals: this.similarInPortals,
            openSimilarInPortals: (item) => this.openSimilarInPortals(item),
        });
        this.menu.bind({
            quickStart: this.quickStartAction,
            seasonContainer: this.seasonContainerRef,
            hasProgress: computed(
                () => this.episodePlaybackPositions().size > 0
            ),
            playbackActive: computed(
                () =>
                    this.startPending() ||
                    this.inlinePlayback() !== null ||
                    this.openingEpisodeId() !== null ||
                    this.activeEpisodeId() !== null
            ),
            startPending: this.startPending,
            resetProgress: () => this.resetProgress(),
            openExternal: (player) => this.openQuickStartExternally(player),
        });
        this.positions.bind({
            displayItem: this.displayItem,
            mappedSeasons: this.mappedSeasons,
        });
        this.watchToggle.bind({
            displayItem: this.displayItem,
            currentSeriesKey: this.currentSeriesKey,
            isVodSeries: this.isVodSeries,
            vodSeriesSeasons: this.vodSeriesSeasons,
            mappedSeasons: this.mappedSeasons,
            excludedEpisodeIds: () => this.seriesWatchExcludedIds(),
            loadEpisodesForSeason: (season) =>
                this.loadEpisodesForSeason(season),
        });
        effect(() => {
            const ownerKey = this.seriesPlaybackOwnerKey();
            untracked(() => this.syncSeriesPlaybackOwner(ownerKey));
        });

        // TMDB season fetch, keyed on (tmdb_id, selected season). With season
        // tabs the first seasonSelected fires immediately when seasons load —
        // usually BEFORE the async show-level TMDB enrichment has written
        // tmdb_id — so the fetch must re-run when the match arrives, not only
        // on selection. fetchSeason is idempotent per (tmdbId, season).
        effect(() => {
            const item = this.displayItem();
            const tmdbId = item?.info?.tmdb_id;
            const seasonKey = this.selectedSeasonKey();
            // Coherence gates instead of timing assumptions. All inputs are
            // read TRACKED so the effect re-runs as each one settles:
            // - the season resource must not be mid-reload — during
            //   detail-to-detail navigation a reused component briefly
            //   pairs the NEW item's tmdb_id with the PREVIOUS item's map
            // - the selected key must exist in the map with episodes — an
            //   empty map would pass seasonCount 0 (suppressing the
            //   title-marker override), and a key retained from the
            //   previous item is only usable when the new item has that
            //   season too (otherwise the container's auto-select re-emits)
            // Re-running on overlay updates cannot loop (fetchSeason skips
            // when its entry already holds the resolved season), and a
            // fetch made with a stale snapshot is overwritten once the
            // real context re-resolves to a different season.
            const seasonsLoading = this.isVodSeries()
                ? this.isVodSeriesSeasonsLoading()
                : this.isSerialSeasonsLoading();
            const seasons = this.mappedSeasons();
            const episodes = seasonKey ? seasons[seasonKey] : undefined;
            if (tmdbId && seasonKey && !seasonsLoading && episodes?.length) {
                untracked(
                    () =>
                        void this.tmdbSeasons.fetchSeason(
                            tmdbId,
                            seasonKey,
                            episodes,
                            {
                                // The season marker can live in either title
                                // field (generic name + descriptive o_name)
                                rawTitle: pickSeasonMarkedTitle(
                                    item?.info?.name,
                                    item?.info?.o_name
                                ),
                                seasonCount: Object.keys(seasons).length,
                            }
                        )
                );
            }
        });

        // Effect to load VOD series seasons when a VOD series item is selected
        effect(() => {
            if (this.isVodSeries()) {
                // Get seasons from the resource
                const seasons = this.stalkerStore.getVodSeriesSeasonsResource();
                this.vodSeriesSeasons.set(
                    mapVodSeriesSeasonsToVm(seasons, this.seriesSeasonTitle())
                );
            } else {
                this.vodSeriesSeasons.set([]);
            }
        });

        // Effect to load playback positions for Stalker series
        effect(() => {
            this.positions.loadShownSeries();
        });

        effect(() => {
            this.positions.applyReconciledSeriesPositions();
        });

        effect(() => {
            const ownerKey = this.seriesPlaybackOwnerKey();
            const playlistId = this.stalkerStore.currentPlaylist()?._id ?? '';
            const seriesId = this.toSeriesId(this.displayItem()?.id ?? 0);
            const canHydrate =
                this.seasonContainerRef() &&
                this.isVodSeries() &&
                this.positions.seriesPositionsLoadedKey() ===
                    this.positions.seriesPositionsKey(playlistId, seriesId) &&
                this.positions.rawSeriesPositions().length > 0;
            this.vodSeriesSeasons();
            untracked(() =>
                this.vodSeasonLoader.hydrateForSavedProgress(
                    canHydrate ? ownerKey : null
                )
            );
        });

        // Dashboard "Continue watching" handoff: once the persisted
        // positions for THIS series are in (so the episode resumes at its
        // saved offset, not from zero) and the target episode is on the
        // page, play it exactly once. A lazy Ministra season the target
        // lives in is hydrated first; the effect re-runs when its episodes
        // land. Mirrors the Xtream serial-details resume effect.
        effect(() => {
            const target = this.seriesResumeTarget();
            const item = this.displayItem();
            const playlistId = this.stalkerStore.currentPlaylist()?._id;
            const seriesXtreamId = this.toSeriesId(item?.id ?? 0);
            const episodesBySeason = this.mappedSeasons();
            const seasons = this.vodSeriesSeasons();
            // Read so the effect re-runs after reconciliation, which is
            // what `onEpisodeClicked` takes the start offset from.
            this.episodePlaybackPositions();
            if (
                !target ||
                !item ||
                !playlistId ||
                seriesXtreamId <= 0 ||
                target.seriesXtreamId !== seriesXtreamId ||
                this.positions.seriesPositionsLoadedKey() !==
                    this.positions.seriesPositionsKey(
                        playlistId,
                        seriesXtreamId
                    )
            ) {
                return;
            }

            const resumeKey = stalkerSeriesResumeKey(playlistId, target);
            if (this.consumedSeriesResumeKey === resumeKey) {
                return;
            }

            const episode = resolveStalkerResumeEpisode({
                target,
                episodesBySeason,
            });
            if (episode) {
                this.consumedSeriesResumeKey = resumeKey;
                // Reconciliation attaches positions by exact or legacy
                // tracking id only; an episode found by coordinates still
                // resumes at the offset the dashboard card displayed.
                const savedOffset = this.positions
                    .rawSeriesPositions()
                    .find(
                        (position) =>
                            position.contentXtreamId === target.contentXtreamId
                    )?.positionSeconds;
                untracked(() => this.onEpisodeClicked(episode, savedOffset));
                return;
            }

            const lazySeason = this.isVodSeries()
                ? findStalkerResumeLazySeason({ target, seasons })
                : null;
            if (
                !lazySeason ||
                !this.seriesResumeSeasonHydration.canRequest(resumeKey)
            ) {
                return;
            }
            this.seriesResumeSeasonHydration.begin(resumeKey);
            untracked(
                () =>
                    void this.loadEpisodesForSeason(lazySeason).then(
                        (answered) =>
                            this.seriesResumeSeasonHydration.settle(
                                resumeKey,
                                answered
                            )
                    )
            );
        });

        effect(() => {
            const session = this.externalPlayback.activeSession();
            const item = this.displayItem();
            const playlistId = this.stalkerStore.currentPlaylist()?._id;
            const seriesId = item ? this.toSeriesId(item.id) : 0;

            if (
                !session?.contentInfo ||
                !playlistId ||
                !seriesId ||
                session.contentInfo.contentType !== 'episode' ||
                session.contentInfo.playlistId !== playlistId ||
                session.contentInfo.seriesXtreamId !== seriesId
            ) {
                this.openingEpisodeId.set(null);
                this.activeEpisodeId.set(null);
                return;
            }

            if (session.status === 'launching') {
                this.openingEpisodeId.set(session.contentInfo.contentXtreamId);
                this.activeEpisodeId.set(null);
                return;
            }

            if (isLiveExternalPlayerSession(session)) {
                this.openingEpisodeId.set(null);
                this.activeEpisodeId.set(session.contentInfo.contentXtreamId);
                return;
            }

            this.openingEpisodeId.set(null);
            this.activeEpisodeId.set(null);
        });

        this.unsubscribePositionUpdates =
            this.playbackPositionBridge.onPlaybackPositionUpdate(
                (data: PlaybackPositionData) => {
                    const playlistId = this.stalkerStore.currentPlaylist()?._id;
                    const item = this.displayItem();
                    const seriesId = item ? this.toSeriesId(item.id) : 0;

                    if (
                        !playlistId ||
                        data.contentType !== 'episode' ||
                        data.playlistId !== playlistId ||
                        data.seriesXtreamId !== seriesId
                    ) {
                        return;
                    }

                    // The facade/runtime already saved this row. Repeat the
                    // idempotent upsert because only this view owns the
                    // scoped-to-legacy cleanup mapping.
                    void this.positions
                        .persistSeriesPosition(playlistId, data)
                        .catch((error: unknown) => {
                            this.logger.error(
                                'Failed to persist runtime series position',
                                error
                            );
                        });
                }
            ) ?? null;
    }

    /**
     * For VOD with embedded series, we create a single "season" with the episodes
     * For regular series, we use the API-fetched seasons
     */
    readonly regularSeasons = computed<StalkerSeriesSeasonVm[]>(() =>
        mapRegularSeriesSeasons(
            this.vodWithSeries(),
            this.stalkerStore.getSerialSeasonsResource()
        )
    );

    /**
     * Get the item to display details for (either vodWithSeries or
     * selectedItem from store). When the input and the store hold the SAME
     * entity, the store copy wins — TMDB enrichment patches the store
     * asynchronously after selection, while the input is a snapshot.
     */
    readonly displayItem = computed<StalkerSelectedVodItem | null>(() => {
        const input = this.vodWithSeries();
        const fromStore = this.selectedItem();
        const sameEntity =
            input &&
            fromStore &&
            normalizeStalkerEntityId(input.id ?? input.stream_id) ===
                normalizeStalkerEntityId(fromStore.id ?? fromStore.stream_id);
        const item = sameEntity ? fromStore : input || fromStore;
        return item ? normalizeStalkerVodDetailsItem(item) : null;
    });

    private readonly seriesSeasonTitle = computed(() =>
        pickSeasonMarkedTitle(
            this.displayItem()?.info?.name,
            this.displayItem()?.info?.o_name
        )
    );

    readonly seriesMode = computed(() =>
        this.isVodSeries()
            ? STALKER_SERIES_DOWNLOAD_MODES.LazyVod
            : this.vodWithSeries()
              ? STALKER_SERIES_DOWNLOAD_MODES.EmbeddedVod
              : STALKER_SERIES_DOWNLOAD_MODES.RegularSeries
    );

    private readonly seriesPlaybackOwnerKey = computed(() => {
        const sourceId = this.stalkerStore.currentPlaylist()?._id?.trim() ?? '';
        const parentSeriesId = normalizeStalkerEntityId(this.displayItem()?.id);
        return sourceId && parentSeriesId
            ? JSON.stringify([sourceId, parentSeriesId, this.seriesMode()])
            : '';
    });

    readonly episodeDownloadAdapter = computed(() => {
        const playlist = this.stalkerStore.currentPlaylist();
        const item = this.displayItem();
        return createStalkerSeriesDownloadAdapter({
            playlist,
            item,
            language:
                this.translateService.currentLang ||
                this.translateService.defaultLang ||
                'en',
            seriesId: this.toSeriesId(item?.id ?? 0),
            seriesMode: this.seriesMode(),
            resolveLazyUrl: (episode) =>
                this.episodeResolver.resolveDownload(playlist, episode),
            resolveUrl: (command, episodeNumber) =>
                this.stalkerStore.fetchLinkToPlay(
                    playlist?.portalUrl ?? '',
                    playlist?.macAddress ?? '',
                    command,
                    episodeNumber
                ),
        });
    });

    /**
     * Adapts both Regular and VOD series data into the format expected by SeasonContainerComponent.
     * Record<string, XtreamSerieEpisode[]> where string is season number/name.
     */
    readonly mappedSeasons = computed<Record<string, XtreamSerieEpisode[]>>(
        () => {
            const displayItem = this.displayItem();
            const base = this.isVodSeries()
                ? mapVodSeriesEpisodes(this.vodSeriesSeasons(), {
                      parentSeriesId: this.toSeriesId(displayItem?.id ?? 0),
                      mode: 'lazy',
                      activityParentSeriesId: displayItem?.id ?? 0,
                      fallbackPoster: displayItem?.info?.movie_image,
                  })
                : mapRegularSeriesEpisodes(
                      this.regularSeasons(),
                      displayItem?.info?.movie_image,
                      this.seriesSeasonTitle(),
                      displayItem?.id ?? 0,
                      this.vodWithSeries() ? 'embedded' : 'regular',
                      [displayItem?.info?.name, displayItem?.info?.o_name]
                  );

            // Overlay lazily fetched TMDB episode data (real names,
            // overviews, stills) — a no-op while nothing is fetched
            const overlaid = this.tmdbSeasons.overlay(
                base,
                displayItem?.info?.tmdb_id
            );
            this.languageTick();
            return withEpisodeTitleFallback(overlaid, (episode) =>
                this.episodeLabel(episode)
            );
        }
    );

    readonly quickStartAction = computed<StalkerQuickStartButton | null>(() => {
        return getStalkerSeriesQuickStartButton({
            isVodSeries: this.isVodSeries(),
            mappedSeasons: this.mappedSeasons(),
            playbackPositions: this.episodePlaybackPositions(),
            vodSeriesSeasons: this.vodSeriesSeasons(),
        });
    });
    /** The hero's button: held while a start is pending, a second press would double it. */
    readonly quickStartButton = computed<StalkerQuickStartButton | null>(() => {
        const button = this.quickStartAction();
        return button && (this.startPending() || this.seasonWatchBatchRunning())
            ? { ...button, disabled: true }
            : button;
    });
    readonly inlineEpisodeState = computed(() => {
        const identity = this.inlinePlaybackEpisodeIdentity();
        const sourceId = this.stalkerStore.currentPlaylist()?._id?.trim() ?? '';
        const parentSeriesId = normalizeStalkerEntityId(this.displayItem()?.id);
        if (
            !identity ||
            this.playbackSessionKey() !== identity.sessionKey ||
            sourceId !== identity.sourceId ||
            parentSeriesId !== identity.parentSeriesId ||
            this.seriesMode() !== identity.seriesMode
        ) {
            return null;
        }
        return resolveStalkerEpisodeStateByStructuralIdentity({
            episodesBySeason: this.mappedSeasons(),
            identity,
        });
    });
    readonly playbackSessionKey = signal('');
    readonly inlineEpisodeMetadata = computed(() =>
        getSeriesEpisodeMetadata(this.inlineEpisodeState())
    );
    readonly inlineSeriesNavigation = computed(() =>
        getSeriesPlaybackNavigation(
            this.inlineEpisodeState(),
            this.settingsStore.seriesAutoplay?.() !== false
        )
    );
    /** "Up Next" rail entries for the inline player (series only). */
    readonly upNextEpisodes = computed<UpNextRailItem[]>(() =>
        buildUpNextRailItems({
            episodesBySeason: this.mappedSeasons(),
            currentEpisodeId: this.inlineEpisodeState()?.episode.id,
            pendingSeasons: this.vodSeasonLoadStates(),
            playbackPositions: this.episodePlaybackPositions(),
        })
    );

    /**
     * Seasons the portal has already answered for on the rail's behalf. An
     * answered-but-empty season is a real answer, so it is recorded here and
     * never asked for again — otherwise the effect below would re-request it
     * on every emission for as long as playback continues.
     */
    private readonly prefetchedSpilloverSeasonIds = new Set<string>();
    /**
     * The last spillover request that *failed*, tagged with the episode that
     * triggered it. A failure is not permanent (it may be a transient network
     * or authorization error), but retrying immediately would loop: the
     * failure itself flips `isLoading` and re-runs the effect. Pinning it to
     * the episode defers the retry to the next playback change instead.
     */
    private spilloverPrefetchFailure: {
        key: string;
        episodeId: string | number;
    } | null = null;

    /**
     * Ministra VOD-series seasons hold no episodes until their tab is opened,
     * so the rail's next-season spillover would silently stop at the end of
     * the playing season. While an episode plays inline, fetch the following
     * season's episodes so the spillover is actually there.
     */
    private readonly prefetchRailSpilloverSeason = effect(() => {
        const episodeState = this.inlineEpisodeState();
        const seasonKey = episodeState?.seasonKey;
        const seasons = this.vodSeriesSeasons();
        if (!this.isVodSeries() || !seasonKey) {
            return;
        }

        const currentIndex = seasons.findIndex(
            (season) => getVodSeriesSeasonKey(season) === seasonKey
        );
        if (currentIndex < 0) return;
        const nextSeason = seasons
            .slice(currentIndex + 1)
            .find(
                (season) =>
                    season.episodes.length ||
                    this.isSeasonHydrationPending(season)
            );
        if (!nextSeason || nextSeason.isLoading || nextSeason.episodes.length) {
            return;
        }

        const prefetchKey = `${nextSeason.video_id}:${nextSeason.id}`;
        const episodeId = episodeState.episode.id;
        if (
            this.prefetchedSpilloverSeasonIds.has(prefetchKey) ||
            (this.spilloverPrefetchFailure?.key === prefetchKey &&
                this.spilloverPrefetchFailure.episodeId === episodeId)
        ) {
            return;
        }

        // Claim the season synchronously: awaiting first would let the
        // `isLoading` flip re-run this effect and fire a duplicate request
        // before the answer arrives. A failure releases the claim below.
        this.prefetchedSpilloverSeasonIds.add(prefetchKey);

        untracked(
            () =>
                void this.loadEpisodesForSeason(nextSeason).then((answered) => {
                    if (answered) {
                        this.spilloverPrefetchFailure = null;
                        return;
                    }

                    this.spilloverPrefetchFailure = {
                        key: prefetchKey,
                        episodeId,
                    };
                    this.prefetchedSpilloverSeasonIds.delete(prefetchKey);
                })
        );
    });

    /**
     * Handles season selection from the container.
     * For VOD Series, triggers lazy loading of episodes.
     */
    onSeasonSelected(seasonKey: string) {
        // The TMDB fetch itself runs from the constructor effect keyed on
        // (tmdb_id, selectedSeasonKey) — see the race note there.
        this.selectedSeasonKey.set(seasonKey);

        if (!this.isVodSeries()) return;

        const seasons = this.vodSeriesSeasons();
        const season = seasons.find(
            (s) => getVodSeriesSeasonKey(s) === seasonKey
        );

        if (season && season.episodes.length === 0) {
            this.loadEpisodesForSeason(season);
        }
    }

    onEpisodePanelSeasonSelected(seasonKey: string): void {
        this.seasonContainerRef()?.cancelRandomEpisode();
        this.onSeasonSelected(seasonKey);
    }

    private readonly vodSeasonLoader = new StalkerVodSeasonEpisodeLoader({
        seasons: this.vodSeriesSeasons,
        ownerKey: () => this.seriesPlaybackOwnerKey(),
        fetchEpisodes: (videoId, seasonId, isCurrent) =>
            this.stalkerStore.fetchVodSeriesEpisodes(
                videoId,
                seasonId,
                isCurrent
            ),
        logError: (message, error) => this.logger.error(message, error),
    });

    /** Resolves true when the portal answered, false when the request failed. */
    loadEpisodesForSeason(season: VodSeriesSeasonVm): Promise<boolean> {
        return this.vodSeasonLoader.load(season);
    }

    /**
     * Determines if the current selected season is loading
     */
    isCurrentSeasonLoading(seasonKey?: string): boolean {
        if (!seasonKey) return false;
        if (!this.isVodSeries()) return false;
        const season = this.vodSeriesSeasons().find(
            (s) => getVodSeriesSeasonKey(s) === seasonKey
        );
        return season?.isLoading ?? false;
    }

    /**
     * Handles episode click from the container
     */
    /**
     * `startTimeOverride` lets the dashboard resume handoff carry the saved
     * offset for an episode whose position row the page could not attach
     * (matched by coordinates only), so it resumes where the card said.
     */
    /** `fromStart` ignores the saved position (the episode menu's "Play from beginning"). */
    onEpisodeClicked(
        episode: XtreamSerieEpisode,
        startTimeOverride?: number,
        forcePlayer?: ExternalPlayerName,
        fromStart = false,
        autoplaySignal?: AbortSignal
    ) {
        if (autoplaySignal?.aborted) return;
        // A newer playback intent wins before any queued start or hydration.
        this.seasonContainerRef()?.cancelRandomEpisode();
        if (this.startPending()) this.autoplayStreak.cancelAutoplay();
        if (this.seasonWatchBatchRunning()) {
            // The batch rewrites the very rows a start resumes from: the
            // choice waits for it, like the Reset and watched rows do.
            this.watchToggle.holdChoice(() =>
                this.onEpisodeClicked(
                    episode,
                    startTimeOverride,
                    forcePlayer,
                    fromStart,
                    autoplaySignal
                )
            );
            return;
        }
        const seriesKey = this.currentSeriesKey();
        if (this.launchQueue.isLaunching(seriesKey)) {
            // The launch cannot be cancelled: the choice replaces its player
            // once it settled.
            this.launchQueue.hold(seriesKey, () =>
                this.startEpisode(
                    episode,
                    startTimeOverride,
                    forcePlayer,
                    fromStart,
                    autoplaySignal
                )
            );
            return;
        }
        this.startEpisode(
            episode,
            startTimeOverride,
            forcePlayer,
            fromStart,
            autoplaySignal
        );
    }

    onEpisodeRestartRequested(episode: XtreamSerieEpisode): void {
        this.onEpisodeClicked(episode, undefined, undefined, true);
    }

    private startEpisode(
        episode: XtreamSerieEpisode,
        startTimeOverride?: number,
        forcePlayer?: ExternalPlayerName,
        fromStart = false,
        autoplaySignal?: AbortSignal
    ): void {
        if (autoplaySignal?.aborted) return;
        const item = this.displayItem();
        const episodeState = resolveSelectedStalkerEpisodeState({
            episodesBySeason: this.mappedSeasons(),
            episode,
        });
        if (!item || !episodeState) return;
        this.syncSeriesPlaybackOwner(this.seriesPlaybackOwnerKey());

        const mappedEpisode = episodeState.episode as StalkerMappedEpisode;
        const isLazyVod = mappedEpisode.custom_sid === 'vod-series';
        const command = mappedEpisode.originalCmd;
        const title = isLazyVod
            ? `${item.info.name} - ${mappedEpisode.title || this.episodeLabel(episodeState.episodeNumber)}`
            : item.info.name;
        const trackingId = Number(mappedEpisode.id);
        const startTime = fromStart
            ? 0
            : (this.episodePlaybackPositions().get(trackingId)
                  ?.positionSeconds ?? startTimeOverride);

        void this.startPlayback(
            command,
            title,
            item.info.movie_image,
            episodeState,
            startTime,
            forcePlayer,
            autoplaySignal
        );
    }

    async playQuickStartEpisode(): Promise<void> {
        const quickStart = this.quickStartAction();
        if (!quickStart || quickStart.disabled) {
            return;
        }

        if (quickStart.action) {
            this.onEpisodeClicked(quickStart.action.episode);
            return;
        }

        if (quickStart.lazySeason) {
            this.seasonContainerRef()?.cancelRandomEpisode();
            const owner = this.seriesPlaybackOwnerKey();
            const shuffleVersion =
                this.seasonContainerRef()?.randomEpisode.requestVersion() ?? 0;
            const profile = capturePersonalScopeGuard();
            const current = () => {
                try {
                    profile();
                } catch {
                    return false;
                }
                return (
                    this.seriesPlaybackOwnerKey() === owner &&
                    (this.seasonContainerRef()?.randomEpisode.requestVersion() ??
                        0) === shuffleVersion
                );
            };
            await this.loadAndPlayVodSeriesSeason(
                quickStart.lazySeason,
                current
            );
        }
    }

    readonly scrollToCast = scrollToCastCrewRow;

    /** Clears every saved episode position of the series. */
    async resetProgress(): Promise<void> {
        const request =
            this.seasonContainerRef()?.watchPresenter.buildResetRequest();
        if (request) {
            await this.handleSeriesPlaybackToggleRequestedFromUi(request);
        }
    }

    /** "Open in external player": the next episode, straight to MPV/VLC. */
    async openQuickStartExternally(player: ExternalPlayerName): Promise<void> {
        const quickStart = this.quickStartAction();
        const episode = quickStart?.disabled
            ? undefined
            : quickStart?.action?.episode;
        if (episode) {
            this.onEpisodeClicked(episode, undefined, player);
        }
    }

    openSimilarInPortals(item: CrossPortalSimilarItem): void {
        void this.router.navigate(this.crossPortalSimilar.buildLink(item));
    }

    openActor(member: TmdbEnrichedCastMember): void {
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        if (!playlistId || !member.tmdbPersonId) {
            return;
        }
        void this.router.navigate([
            '/workspace/stalker',
            playlistId,
            'actor',
            member.tmdbPersonId,
        ]);
    }

    /** Clickable year/genre/country chips (Discover pages) */
    private readonly tmdbEnrichment = inject(TmdbEnrichmentService);

    readonly discover = createDiscoverFacetNavigation(() => {
        const playlistId = this.stalkerStore.currentPlaylist()?._id;
        // Discover reads its results from TMDB, so a chip must not offer a
        // page that enrichment cannot fill
        return playlistId && this.tmdbEnrichment.isEnabled()
            ? { portal: 'stalker', mediaType: 'tv', playlistId }
            : null;
    });

    goBack() {
        const back = resolveStalkerBackNavigation(
            window.history.state,
            this.stalkerStore.selectedItem()
        );
        // Closing the detail is unconditional: a `none` decision (no return
        // target, or a marker left by an earlier handoff) still returns the
        // user to the category list — it only suppresses the navigation.
        this.miniPlayer.closingInPlace();
        this.closeInlinePlayer();
        this.backClicked.emit();
        this.stalkerStore.clearSelectedItem();

        if (back.kind === 'history-back') {
            // One-shot: retire the contract so a browser Forward onto this
            // entry cannot replay it for a freshly opened title.
            consumeStalkerReturnMarker();
            this.location.back();
        } else if (back.kind === 'navigate') {
            void this.router.navigateByUrl(back.url);
        }
    }

    toSeriesId(id: string | number): number {
        return toStalkerSeriesId(id);
    }

    private episodeLabel(episode: number): string {
        return this.translateService.instant('PORTALS.DETAIL.EPISODE_NUMBER', {
            episode,
        });
    }

    closeInlinePlayer(): void {
        this.autoplayStreak.cancelAutoplay();
        this.seriesPlaybackRequestGeneration += 1;
        this.inlinePlayback.set(null);
        this.inlinePlaybackEpisodeIdentity.set(null);
        this.playbackSessionKey.set('');
        this.positionWriter.reset();
    }

    handleInlineTimeUpdate(event: PlaybackPositionUpdate): void {
        this.positionWriter.handleTimeUpdate(event);
    }

    showCopyNotification(): void {
        this.notifications.success('PORTALS.STREAM_URL_COPIED');
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        void launch;
    }

    playPreviousEpisode(): void {
        const previous = this.inlineEpisodeState()?.previous;
        if (!previous) {
            return;
        }
        this.onEpisodeClicked(previous);
    }

    playNextEpisode(): void {
        const next = this.inlineEpisodeState()?.next;
        if (!next) {
            return;
        }
        this.onEpisodeClicked(next);
    }

    playUpNextEpisode(
        item: UpNextRailItem & { autoplaySignal?: AbortSignal }
    ): void {
        this.onEpisodeClicked(
            item.episode as XtreamSerieEpisode,
            undefined,
            undefined,
            false,
            item.autoplaySignal
        );
    }

    handleInlinePlaybackEnded(): void {
        const navigation = this.inlineSeriesNavigation();
        if (
            this.startPending() ||
            !navigation?.autoplayEnabled ||
            !navigation.canNext ||
            !this.autoplayStreak.beginAutoplay()
        ) {
            return;
        }
        this.playNextEpisode();
    }

    /**
     * The "…" menu's MPV/VLC launch: an episode of this series still running
     * externally is closed first, never doubled; a failed close or a page
     * that moved on meanwhile keeps the running player.
     */
    private async openEpisodeExternally(
        playback: ResolvedPortalPlayback,
        player: ExternalPlayerName,
        request: StalkerSeriesPlaybackRequestContext
    ): Promise<void> {
        // `closeInlinePlayer()` just retired `request`'s generation; a fresh
        // one covers the close round trip, the identity check the series.
        const generation = this.seriesPlaybackRequestGeneration;
        const replaced = await this.replaceOwnExternalSession(
            playback.contentInfo
        );
        if (
            !replaced ||
            !this.isPlaybackRequestCurrent({ ...request, generation })
        ) {
            return;
        }
        let session: ExternalPlayerSession | void;
        try {
            session = await this.portalPlayer.openExternalPlayback(
                playback,
                player
            );
        } catch (error) {
            // The caller's catch would read the retired generation and stay
            // silent; the user chose this launch and gets its failure.
            if (!this.isPlaybackRequestCurrent({ ...request, generation }))
                return;
            this.logger.error('External episode launch failed', error);
            this.notifications.error('PORTALS.PLAYBACK_ERROR');
            return;
        }
        // The viewer left the series, or started something else, while the
        // launch sat inside the player IPC: the player it opened must not
        // stay beside what they chose since.
        if (
            session &&
            !this.isPlaybackRequestCurrent({ ...request, generation })
        ) {
            await this.externalPlayback
                .closeSession(session)
                .catch((error: unknown) =>
                    this.logger.warn(
                        'Closing a superseded external player failed',
                        error
                    )
                );
        }
    }

    /** Closes an episode of this series still running externally; false keeps it. */
    private replaceOwnExternalSession(
        own: PlayerContentInfo | undefined
    ): Promise<boolean> {
        return replaceOwnedExternalSession(
            this.externalPlayback,
            (info) =>
                info.contentType === 'episode' &&
                info.playlistId === own?.playlistId &&
                info.seriesXtreamId === own?.seriesXtreamId,
            (message, error) => this.logger.warn(message, error)
        );
    }

    private async startPlayback(
        cmd: string | undefined,
        title: string | undefined,
        thumbnail: string | undefined,
        episodeState: SeriesPlaybackEpisodeState<XtreamSerieEpisode>,
        startTime?: number,
        forcePlayer?: ExternalPlayerName,
        autoplaySignal?: AbortSignal
    ): Promise<void> {
        if (autoplaySignal?.aborted) return;
        const generation = ++this.seriesPlaybackRequestGeneration;
        this.pendingStart.set(null);
        const episodeNum = episodeState.episodeNumber;
        const episodeId = Number(episodeState.episode.id);
        const request: StalkerSeriesPlaybackRequestContext = {
            requireProfile: capturePersonalScopeGuard(),
            generation,
            usesEmbeddedPlayer:
                !forcePlayer && this.portalPlayer.isEmbeddedPlayer(),
            identity: captureStalkerEpisodePlaybackSessionIdentity({
                sourceId: this.stalkerStore.currentPlaylist()?._id,
                parentSeriesId: this.displayItem()?.id,
                seriesMode: this.seriesMode(),
                episodeState,
            }),
        };
        if (request.usesEmbeddedPlayer && !request.identity) return;

        const pendingSeriesId = this.currentSeriesKey();
        this.pendingStart.set({ seriesKey: pendingSeriesId, generation });
        const cancel = () => {
            if (generation !== this.seriesPlaybackRequestGeneration) return;
            this.seriesPlaybackRequestGeneration++;
            this.pendingStart.set(null);
            this.autoplayStreak.cancelAutoplay();
        };
        autoplaySignal?.addEventListener('abort', cancel, { once: true });
        try {
            const episode = episodeState.episode as StalkerMappedEpisode;
            if (episode.custom_sid === 'vod-series') {
                cmd = await this.episodeResolver.resolveCommand(
                    this.stalkerStore.currentPlaylist(),
                    episode
                );
                if (!this.isPlaybackRequestCurrent(request)) return;
            }
            const playback = await this.stalkerStore.resolveVodPlayback(
                cmd,
                title,
                thumbnail,
                episodeNum,
                episodeId,
                startTime
            );
            if (!this.isPlaybackRequestCurrent(request)) return;

            const resolvedPlayback =
                episodeState && playback.contentInfo?.contentType === 'episode'
                    ? {
                          ...playback,
                          contentInfo: {
                              ...playback.contentInfo,
                              ...(episode.activityIdentity
                                  ? {
                                        activityIdentity:
                                            episode.activityIdentity,
                                    }
                                  : {}),
                              seasonNumber: episodeState.seasonNumber,
                              episodeNumber: episodeState.episodeNumber,
                          },
                      }
                    : playback;

            this.positionWriter.reset();
            if (request.usesEmbeddedPlayer && request.identity) {
                this.setInlinePlayback(resolvedPlayback, request.identity);
                return;
            }

            this.closeInlinePlayer();
            if (forcePlayer) {
                const launchRequest = {
                    ...request,
                    generation: this.seriesPlaybackRequestGeneration,
                };
                // Awaited so the start stays pending through the close of the
                // previous player and the launch itself.
                await this.launchQueue.run(
                    pendingSeriesId,
                    () =>
                        this.openEpisodeExternally(
                            resolvedPlayback,
                            forcePlayer,
                            launchRequest
                        ),
                    {
                        stillShown: () =>
                            this.isPlaybackRequestCurrent(launchRequest),
                        replacePlayer: () =>
                            this.replaceOwnExternalSession(
                                resolvedPlayback.contentInfo
                            ),
                    }
                );
            } else {
                void this.portalPlayer.openResolvedPlayback(
                    resolvedPlayback,
                    true
                );
            }
        } catch (error) {
            if (!this.isPlaybackRequestCurrent(request)) return;
            this.autoplayStreak.cancelAutoplay();
            this.logger.error('Failed to start inline series playback', error);
            this.notifications.error(
                error instanceof Error && error.message === 'nothing_to_play'
                    ? 'PORTALS.CONTENT_NOT_AVAILABLE'
                    : 'PORTALS.PLAYBACK_ERROR'
            );
        } finally {
            autoplaySignal?.removeEventListener('abort', cancel);
            if (this.pendingStart()?.generation === generation)
                this.pendingStart.set(null);
        }
    }

    private isPlaybackRequestCurrent(
        request: StalkerSeriesPlaybackRequestContext
    ): boolean {
        try {
            request.requireProfile();
        } catch {
            return false;
        }
        if (request.generation !== this.seriesPlaybackRequestGeneration) {
            return false;
        }
        if (!request.identity) return true;

        const identity = request.identity;
        const episodeState = resolveStalkerEpisodeStateByIdentity({
            episodesBySeason: this.mappedSeasons(),
            identity,
        });
        const currentIdentity = captureStalkerEpisodePlaybackSessionIdentity({
            sourceId: this.stalkerStore.currentPlaylist()?._id,
            parentSeriesId: this.displayItem()?.id,
            seriesMode: this.seriesMode(),
            episodeState,
        });
        return currentIdentity?.sessionKey === identity.sessionKey;
    }

    ngOnDestroy(): void {
        window.removeEventListener(
            'iptvnator-profile-switched',
            this.profileSwitched
        );
        this.vodSeasonLoader.destroy();
        this.unsubscribePositionUpdates?.();
        this.closeInlinePlayer();
    }

    private setInlinePlayback(
        playback: ResolvedPortalPlayback,
        identity: StalkerEpisodePlaybackSessionIdentity
    ): void {
        this.playbackSessionKey.set(identity.sessionKey);
        this.inlinePlaybackEpisodeIdentity.set(
            toStalkerEpisodePlaybackStructuralIdentity(identity)
        );
        this.inlinePlayback.set(playback);
    }

    private syncSeriesPlaybackOwner(ownerKey: string): void {
        if (ownerKey === this.currentSeriesPlaybackOwnerKey) return;
        this.currentSeriesPlaybackOwnerKey = ownerKey;
        this.closeInlinePlayer();
    }

    handlePlaybackToggleRequested(
        request: SeasonContainerPlaybackToggleRequest
    ): Promise<void> {
        return this.watchToggle.handlePlaybackToggleRequested(request);
    }

    handlePlaybackToggleRequestedFromUi(
        request: SeasonContainerPlaybackToggleRequest
    ): void {
        void this.handlePlaybackToggleRequested(request).catch(
            (error: unknown) => {
                this.logger.error(
                    'Failed to update series playback position',
                    error
                );
            }
        );
    }

    handleSeasonPlaybackToggleRequested(
        request: SeasonContainerSeasonPlaybackToggleRequest
    ): Promise<void> {
        return this.watchToggle.handleSeasonPlaybackToggleRequested(request);
    }

    handleSeasonPlaybackToggleRequestedFromUi(
        request: SeasonContainerSeasonPlaybackToggleRequest
    ): void {
        void this.handleSeasonPlaybackToggleRequested(request).catch(
            (error: unknown) => {
                this.logger.error(
                    'Failed to toggle season watched state',
                    error
                );
            }
        );
    }

    /**
     * True for a season the portal has never answered for. A season that
     * answered with zero episodes is loaded-and-empty, not pending — treating
     * it as pending would keep the series label countless forever and make
     * every series toggle re-fetch it.
     */
    private isSeasonHydrationPending(season: VodSeriesSeasonVm): boolean {
        return isVodSeasonHydrationPending(season);
    }

    /** Seasons whose episode lists still need a portal request (lazy VOD). */
    readonly hasUnloadedVodSeasons = computed(
        () =>
            this.isVodSeries() &&
            this.vodSeriesSeasons().some((season) =>
                this.isSeasonHydrationPending(season)
            )
    );

    /** Per-season load state for the fullscreen episode panel (lazy VOD). */
    readonly vodSeasonLoadStates = computed(() =>
        this.isVodSeries()
            ? getVodSeasonLoadStates(this.vodSeriesSeasons())
            : {}
    );

    /** The seasons still to load, for the season tabs' auto-selection. */
    readonly unloadedVodSeasonKeys = computed(() =>
        Object.keys(this.vodSeasonLoadStates())
    );

    handleSeriesPlaybackToggleRequested(
        request: SeasonContainerSeriesPlaybackToggleRequest
    ): Promise<void> {
        return this.watchToggle.handleSeriesPlaybackToggleRequested(request);
    }

    handleSeriesPlaybackToggleRequestedFromUi(
        request: SeasonContainerSeriesPlaybackToggleRequest
    ): void {
        void this.handleSeriesPlaybackToggleRequested(request).catch(
            (error: unknown) => {
                this.logger.error(
                    'Failed to toggle series watched state',
                    error
                );
            }
        );
    }

    /**
     * Mirrors the exclusions the template binds into the season container
     * (playingEpisodeId / activeEpisodeId / openingEpisodeId): the episode
     * playing or launching is never bulk-marked, because its live position
     * ticks would immediately overwrite the full-progress row.
     */
    private seriesWatchExcludedIds(): ReadonlySet<number> {
        const ids = [
            this.openingEpisodeId(),
            this.activeEpisodeId(),
            this.inlinePlayback()?.contentInfo?.contentXtreamId ?? null,
        ].filter((id): id is number => id !== null);
        return new Set(ids);
    }

    private async loadAndPlayVodSeriesSeason(
        season: VodSeriesSeasonVm,
        current: () => boolean,
        visitedSeasonIds = new Set<string>()
    ): Promise<void> {
        if (!current() || visitedSeasonIds.has(season.id)) {
            return;
        }
        visitedSeasonIds.add(season.id);

        if (season.episodes.length === 0) {
            await this.loadEpisodesForSeason(season);
        }

        if (!current()) return;
        const quickStart = this.quickStartAction();
        if (!quickStart || quickStart.disabled) {
            return;
        }

        if (quickStart.action) {
            this.onEpisodeClicked(quickStart.action.episode);
            return;
        }

        if (quickStart.lazySeason) {
            await this.loadAndPlayVodSeriesSeason(
                quickStart.lazySeason,
                current,
                visitedSeasonIds
            );
        }
    }
}
