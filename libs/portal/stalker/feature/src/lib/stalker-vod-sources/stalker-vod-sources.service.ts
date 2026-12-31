import {
    DestroyRef,
    Injectable,
    Injector,
    computed,
    effect,
    inject,
    linkedSignal,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import {
    VodMultiSourceHostService,
    VodMultiSourceUiService,
} from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    createExternalPlaybackButtonState,
    createLogger,
    isLiveExternalPlayerSession,
    replaceOwnedExternalSession,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { personalScopeGeneration } from '@iptvnator/services/profiles/active-scope';
import {
    hasReachedPlaybackStart,
    type ExternalPlayerName,
    type PlaybackPositionData,
    type PlaybackPositionUpdate,
    type PlayerContentInfo,
    type ResolvedPortalPlayback,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import {
    DETAIL_VOD_SOURCES,
    type DetailVodPinnedStart,
    type DetailVodSources,
} from '@iptvnator/ui/playback';
import { resumeFromMiniPlayer } from '@iptvnator/ui/playback/mini-player';
import type { PendingExternalLaunch } from '../stalker-vod-detail-actions';
import {
    stalkerVodMovie,
    type StalkerVodMoviePlaylist,
} from './stalker-vod-movie';

/** The movie page: what it shows and how its player is reached. */
export interface StalkerVodSourcesHost {
    readonly item: () => VodDetailsItem | null;
    readonly playlist: () => StalkerVodMoviePlaylist | null | undefined;
    readonly inlinePlayback: Signal<ResolvedPortalPlayback | null>;
    /** The stored position of the page's own copy. */
    readonly position: Signal<PlaybackPositionData | null>;
    /** Enters the page's starts: the newest one wins, whichever copy it is for. */
    readonly beginStart: () => PendingExternalLaunch;
    readonly mount: (playback: ResolvedPortalPlayback) => void;
    readonly closeInlinePlayer: () => void;
}

/**
 * Copies of a Stalker movie in the user's other sources: finds them, plays
 * them in the page's own player and keeps their positions apart from the
 * page's own copy. The session itself is the one the Xtream page uses.
 *
 * Component-provided, as the session must end with the page.
 */
@Injectable()
export class StalkerVodSources implements DetailVodSources {
    readonly multiSource = inject(VodMultiSourceHostService);
    readonly ui = inject(VodMultiSourceUiService);
    private readonly injector = inject(Injector);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly positions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly notifications = inject(NotificationService);
    private readonly bridge = inject(PlaybackPositionRuntimeBridgeService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly logger = createLogger('StalkerVodSources');

    private readonly host = signal<StalkerVodSourcesHost | null>(null);
    private readonly movie = computed(() => {
        const host = this.host();
        return host ? stalkerVodMovie(host.item(), host.playlist()) : null;
    });
    /** Another source's copy on its way into MPV or VLC. */
    private readonly launching = signal<PlayerContentInfo | null>(null);
    readonly startedCopy = computed(
        () => this.launching() ?? this.ui.activeAlternativeSource()
    );
    private readonly external = createExternalPlaybackButtonState({
        session: computed(() => this.externalPlayback.activeSession()),
        playlistId: computed(() => this.movie()?.playlistId),
        contentId: computed(() => this.movie()?.contentId),
        alsoOwns: this.startedCopy,
    });
    /** The last position seen, whichever copy it belongs to. */
    private readonly livePosition = linkedSignal(
        () => this.host()?.position() ?? null
    );

    /** The newest start made here among the page's own. */
    private claim: PendingExternalLaunch | null = null;
    /** What a pick in the list put into the player; the rest is the page's own. */
    private mounted: ResolvedPortalPlayback | null = null;
    /** The engine has reached the point it was asked to resume from. */
    private reachedStart = false;

    /** Call once, from the host's constructor. */
    bind(host: StalkerVodSourcesHost): void {
        this.host.set(host);
        this.ui.bind({
            routePlaylistId: computed(() => this.movie()?.playlistId),
            routeContentId: computed(() => this.movie()?.contentId ?? NaN),
            inlinePlayback: host.inlinePlayback,
            externalPlayback: this.external.matchedSession,
            routePosition: host.position,
            livePosition: this.livePosition,
            acceptTimeUpdate: (event) => this.acceptTimeUpdate(event),
        });
        this.multiSource.bind({
            movie: this.movie,
            playbackLive: this.ui.playbackLive,
            playbackStartBlocked: computed(
                () =>
                    this.launching() !== null || this.external.isLaunchPending()
            ),
            claimStart: () => (this.claim = host.beginStart()),
            startPlayback: (playback, isCurrent, player) =>
                this.startCopy(playback, isCurrent, player),
        });
        this.followOwnStarts(host);
        this.followPositions(host);
        // Back from the mini player, which played a copy from another source.
        resumeFromMiniPlayer(
            ({ contentInfo }) => !!this.copyElsewhere(contentInfo),
            ({ contentInfo }, seconds) => {
                const copy = this.copyElsewhere(contentInfo);
                if (copy) {
                    this.multiSource.reportPosition(seconds);
                    void this.multiSource.play(copy.id);
                }
            }
        );
    }

    /**
     * Takes a position the page's player saved. True when it belongs to the
     * page's own copy, which then shows it as its own.
     */
    track(position: PlaybackPositionData): boolean {
        if (!this.movie() || this.isOwnCopy(position)) {
            return true;
        }
        this.livePosition.set(position);
        return false;
    }

    async playPinned(options: DetailVodPinnedStart = {}): Promise<boolean> {
        const { restart, player } = options;
        const outcome = await this.multiSource.playPinnedSource(
            restart ? () => Promise.resolve(0) : this.ui.resumeSecondsFor,
            { player, replacePlaying: restart || !!player, exceptRoute: true }
        );
        return outcome !== 'unavailable';
    }

    async resetPinned(): Promise<void> {
        const pinned = this.ui.pinnedCopy();
        if (!pinned) {
            return;
        }
        const scope = personalScopeGeneration();
        const pending = this.host()?.beginStart();
        try {
            await this.positions.clearPlaybackPositionOrThrow(
                pinned.playlistId,
                pinned.contentId,
                'vod'
            );
        } catch (error) {
            this.logger.error('Resetting the position failed', error);
            return;
        } finally {
            pending?.settle();
        }
        if (
            scope !== personalScopeGeneration() ||
            this.ui.pinnedCopy()?.id !== pinned.id
        ) {
            return;
        }
        this.ui.forgetPinnedPosition();
        this.livePosition.set(this.host()?.position() ?? null);
        this.notifications.success('PORTALS.DETAIL.PROGRESS_RESET');
    }

    /**
     * Puts a copy picked in the list, pinned or tried after a failure into
     * the page's player. False when something newer took over meanwhile or the
     * running external player could not be closed.
     */
    private async startCopy(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        const host = this.host();
        if (!host) {
            return false;
        }
        try {
            const free = await replaceOwnedExternalSession(
                this.externalPlayback,
                (info) => this.ownsContent(info),
                (message, error) => this.logger.warn(message, error)
            );
            if (!free || !isCurrent()) {
                return false;
            }
            // The same movie, watched from elsewhere.
            this.injector
                .get(StalkerStore)
                .recordVodViewed(
                    playback.streamUrl,
                    this.movie()?.title,
                    playback.thumbnail ?? undefined
                );
            if (player || !this.portalPlayer.isEmbeddedPlayer()) {
                return await this.launchCopy(playback, isCurrent, player);
            }
            this.mounted = playback;
            host.mount(playback);
            this.ui.beginPlayback();
            return true;
        } catch (error) {
            if (isCurrent()) {
                this.logger.error('Playing another copy failed', error);
                this.notifications.error('PORTALS.PLAYBACK_ERROR');
            }
            return false;
        }
    }

    private async launchCopy(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        this.host()?.closeInlinePlayer();
        // Closing counts as a start of the page's own.
        this.claim?.rebase();
        const copy = playback.contentInfo ?? null;
        this.launching.set(copy);
        try {
            const session = await (player
                ? this.portalPlayer.openExternalPlayback(playback, player)
                : this.portalPlayer.openResolvedPlayback(playback, true));
            const running =
                session?.status === 'opened' || session?.status === 'playing';
            if (running && isCurrent()) {
                return true;
            }
            if (session && isLiveExternalPlayerSession(session)) {
                await this.externalPlayback.closeSession(session);
            }
            return false;
        } finally {
            if (this.launching() === copy) {
                this.launching.set(null);
            }
        }
    }

    /**
     * Play, Resume and the menu start the page's own copy without asking
     * here, so the copy in use is read off what then plays.
     */
    private followOwnStarts(host: StalkerVodSourcesHost): void {
        effect(() => {
            const playback = host.inlinePlayback();
            untracked(() => {
                this.reachedStart = false;
                if (
                    playback?.contentInfo &&
                    playback !== this.mounted &&
                    this.isOwnCopy(playback.contentInfo)
                ) {
                    this.ownCopyStarted(playback.startTime ?? 0);
                }
            });
        });
        effect(() => {
            const session = this.externalPlayback.activeSession();
            untracked(() => {
                if (
                    session?.contentInfo?.contentType === 'vod' &&
                    isLiveExternalPlayerSession(session) &&
                    this.isOwnCopy(session.contentInfo) &&
                    !this.launching() &&
                    this.ui.activeAlternativeSource()
                ) {
                    this.ownCopyStarted(host.position()?.positionSeconds ?? 0);
                }
            });
        });
    }

    private ownCopyStarted(seconds: number): void {
        this.multiSource.reportPosition(seconds);
        this.multiSource.markRouteSourceActive();
        this.ui.beginPlayback();
    }

    private followPositions(host: StalkerVodSourcesHost): void {
        // MPV and VLC have no time updates of their own on the page.
        const unsubscribe = this.bridge.onPlaybackPositionUpdate((data) => {
            if (this.ownsContent(data)) {
                this.livePosition.set(data);
            }
        });
        this.destroyRef.onDestroy(() => unsubscribe?.());
        effect(() => {
            const position = this.livePosition();
            if (!position) {
                return;
            }
            untracked(() => {
                // The inline player reports its own time, ahead of this row.
                if (host.inlinePlayback()) {
                    this.multiSource.seedResumePosition(
                        position.positionSeconds
                    );
                } else {
                    this.multiSource.reportPosition(position.positionSeconds);
                }
            });
        });
    }

    private acceptTimeUpdate(event: PlaybackPositionUpdate): boolean {
        const playback = this.host()?.inlinePlayback();
        this.reachedStart ||=
            !!playback &&
            hasReachedPlaybackStart(event, playback.startTime ?? 0);
        return this.reachedStart;
    }

    /** The listed copy that `info` names, unless it is the page's own. */
    private copyElsewhere(info: CopyInfo | undefined) {
        return info?.contentType === 'vod' && !this.isOwnCopy(info)
            ? this.multiSource
                  .sources()
                  .find(
                      (source) =>
                          source.playlistId === info.playlistId &&
                          source.contentId === info.contentXtreamId
                  )
            : undefined;
    }

    private ownsContent(info: CopyInfo): boolean {
        const started = this.startedCopy();
        return (
            info.contentType === 'vod' &&
            (this.isOwnCopy(info) ||
                (!!started &&
                    info.playlistId === started.playlistId &&
                    info.contentXtreamId === started.contentXtreamId))
        );
    }

    private isOwnCopy(info: CopyInfo): boolean {
        const movie = this.movie();
        return (
            !!movie &&
            info.playlistId === movie.playlistId &&
            Number(info.contentXtreamId) === movie.contentId
        );
    }
}

type CopyInfo = Pick<
    PlaybackPositionData | PlayerContentInfo,
    'playlistId' | 'contentXtreamId' | 'contentType'
>;

/** For every host of a Stalker movie page. */
export const STALKER_VOD_SOURCES_PROVIDERS = [
    VodMultiSourceHostService,
    VodMultiSourceUiService,
    StalkerVodSources,
    { provide: DETAIL_VOD_SOURCES, useExisting: StalkerVodSources },
];
