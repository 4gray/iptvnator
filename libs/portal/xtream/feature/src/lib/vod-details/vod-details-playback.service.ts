import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    DestroyRef,
    Injectable,
    Signal,
    computed,
    inject,
    signal,
} from '@angular/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
    createExternalPlaybackButtonState,
    createInlinePlaybackPositionWriter,
    createLogger,
    createPendingPlaybackStart,
} from '@iptvnator/portal/shared/util';
import { resolveXtreamVodPlaybackSource } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import {
    ExternalPlayerName,
    ExternalPlayerSession,
    PlaybackPositionData,
    PlaybackPositionUpdate,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    XtreamVodDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import {
    MiniPlayerService,
    resumeFromMiniPlayer,
} from '@iptvnator/ui/playback/mini-player';
import {
    closeRunningExternalSession,
    runningExternalSession,
} from './vod-details-external-session';
import {
    createExternalLaunchOwner,
    startRouteOwnedPlayback,
} from './vod-details-external-launch-owner';
import {
    injectXtreamRecentHistory,
    xtreamPlayedDetail,
} from '../xtream-recent-history';
import {
    settleOwnedExternalLaunch,
    VodExternalLaunchClaim,
} from './vod-details-external-launch';
import { resolveXtreamVodPlaybackPresentation } from './vod-details-playback-presentation';
import { VodDetailsPositionState } from './vod-details-position-state';
import {
    hasVodResetTarget,
    type VodResetTarget,
} from './vod-details-reset-target';

export interface VodDetailsPlaybackBindings {
    /** Current vod id resolved from the route */
    vodId: Signal<number>;
    /** Usable metadata of the selected VOD, if any */
    vodInfo: Signal<XtreamVodInfo | null>;
    /**
     * The source playing when it is NOT the route's own. An external player
     * launched for an alternative carries that playlist's ids, so without
     * this the session belongs to no page and never offers Stop.
     */
    activeSource?: Signal<PlayerContentInfo | null>;
    /** Retires a source resolution that the accepted fallback now supersedes. */
    supersedePendingSwitch: () => void;
    /** An MPV/VLC launch failed while nothing superseded it; the page tells the user. */
    reportExternalLaunchFailure?: (error: unknown) => void;
    /** The copy the page's actions act on, for telling a pending reset's copy apart. */
    resetTarget?: Signal<VodResetTarget | null>;
    /** The page's primary Play / Continue, for a return from the mini player. */
    resumeFromMiniPlayer?: () => void;
}

/**
 * Component-provided service that owns the playback concern of the VOD
 * details route: inline playback state, playback positions, external
 * player sessions, and play/resume actions.
 */
@Injectable()
export class VodDetailsPlaybackService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    private readonly playbackPositionBridge = inject(
        PlaybackPositionRuntimeBridgeService
    );
    private readonly logger = createLogger('VodDetailsPlayback');

    /** Signals bound from the host component via `bind()` */
    private readonly bindings = signal<VodDetailsPlaybackBindings | null>(null);
    private readonly externalLaunchOwner = createExternalLaunchOwner(
        () => this.xtreamStore.currentPlaylist()?.id,
        () => this.bindings()?.vodId()
    );
    /** What this page launched externally, see {@link VodExternalLaunchClaim}. */
    private readonly externalLaunch = new VodExternalLaunchClaim(
        this.externalLaunchOwner
    );

    /** Stored positions of the page, see {@link VodDetailsPositionState}. */
    private readonly positions = new VodDetailsPositionState({
        playlistId: () => this.xtreamStore.currentPlaylist()?.id,
        contentId: () => this.bindings()?.vodId(),
        alternative: () => this.bindings()?.activeSource?.() ?? null,
    });

    readonly inlinePlayback = signal<ResolvedPortalPlayback | null>(null);
    /** The LAST position seen, whichever copy produced it. */
    readonly vodPlaybackPosition = this.positions.last;
    /** The ROUTE copy's own row: what Resume, its label and its timecode read. */
    readonly routePlaybackPosition = this.positions.route;

    private readonly externalButton = createExternalPlaybackButtonState({
        session: this.externalPlayback.activeSession,
        playlistId: computed(() => this.xtreamStore.currentPlaylist()?.id),
        contentId: computed(() => this.bindings()?.vodId()),
        alsoOwns: computed(
            () =>
                this.externalLaunchOwner.current() ??
                this.bindings()?.activeSource?.() ??
                null
        ),
    });

    readonly matchedExternalPlayback = this.externalButton.matchedSession;
    readonly externalPrimaryLabel = this.externalButton.primaryLabel;
    readonly externalPrimaryIcon = this.externalButton.primaryIcon;
    readonly isExternalLaunchPending = computed(
        () =>
            this.externalLaunch.pendingGeneration() !== null ||
            this.externalButton.isLaunchPending()
    );
    readonly isExternalStopAction = this.externalButton.isStopAction;
    readonly externalPrimaryButtonState = this.externalButton.buttonState;

    /** Whether the ROUTE copy has somewhere to resume from. */
    readonly hasPlaybackPosition = this.positions.hasResumable;

    constructor() {
        const refreshPosition = () => {
            const id = this.xtreamStore.currentPlaylist()?.id;
            const contentId = this.bindings()?.vodId();
            if (id && contentId && !this.inlinePlayback())
                void this.loadPosition(id, contentId).catch(() => undefined);
        };
        const switched = () => {
            this.pendingResets.set([]);
            this.startGeneration++;
            this.pendingStart.retire(this.bindings()?.vodId());
            this.closeInlinePlayer();
            this.positions.reset();
            refreshPosition();
        };
        // Back from the mini player: the page's own Play / Continue.
        resumeFromMiniPlayer(
            () => !!this.bindings()?.vodInfo() && this.positionLoaded(),
            () => this.bindings()?.resumeFromMiniPlayer?.()
        );
        const stopActivityUpdates = observeActivityChanges(refreshPosition);
        window.addEventListener('iptvnator-profile-switched', switched);
        const unsubscribePositionUpdates =
            this.playbackPositionBridge.onPlaybackPositionUpdate(
                (data: PlaybackPositionData) => this.positions.trackOwned(data)
            ) ?? null;

        inject(DestroyRef).onDestroy(() => {
            stopActivityUpdates();
            window.removeEventListener('iptvnator-profile-switched', switched);
            this.positions.destroy();
            unsubscribePositionUpdates?.();
        });
    }

    /** Wires the host component's context signals. Call once at construction. */
    bind(bindings: VodDetailsPlaybackBindings): void {
        this.bindings.set(bindings);
    }

    /**
     * The playback the route copy resolves to, with the saved resume point
     * when `resume` is set. Null when the item carries no playable source
     * or no playlist is current.
     */
    buildVodPlayback(
        vodItem: XtreamVodDetails | null,
        resume: boolean
    ): ResolvedPortalPlayback | null {
        if (!vodItem) {
            return null;
        }

        const source = resolveXtreamVodPlaybackSource(vodItem);
        const playlist = this.xtreamStore.currentPlaylist();
        if (!source || !playlist) {
            return null;
        }
        const streamUrl = this.xtreamStore.constructVodStreamUrl(vodItem);
        if (!streamUrl) return null;

        const presentation = resolveXtreamVodPlaybackPresentation(vodItem);
        // Master's sparse-details fallback: a provider that omits the route
        // id still has the stream id on the resolved source.
        const routeVodId = this.bindings()?.vodId();
        const id =
            routeVodId != null &&
            Number.isSafeInteger(routeVodId) &&
            routeVodId > 0
                ? routeVodId
                : source.streamId;
        // The ROUTE copy's row, not the last position seen: Resume starts the
        // route's stream, and an alternative's timecode belongs to a
        // different (playlist, stream) key.
        const position = resume ? this.routePlaybackPosition() : null;

        this.logger.debug('buildVodPlayback resolved ID', { id, resume });

        const contentInfo: PlayerContentInfo = {
            playlistId: playlist.id,
            contentXtreamId: id,
            contentType: 'vod',
        };
        return {
            streamUrl,
            title: presentation.title,
            thumbnail: presentation.posterUrl,
            ...(position ? { startTime: position.positionSeconds } : {}),
            contentInfo,
            userAgent: playlist.userAgent,
            referer: playlist.referrer,
            origin: playlist.origin,
        };
    }

    /** `player` forces MPV/VLC (the "…" menu); the start is route-owned either way. */
    async playVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, false);
        return playback ? await this.startPlayback(playback, player) : false;
    }

    async resumeVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        const playback = this.buildVodPlayback(vodItem, true);
        return playback ? await this.startPlayback(playback, player) : false;
    }

    onPrimaryAction(vodItem: XtreamVodDetails | null): void {
        if (!vodItem) return;
        if (this.isExternalStopAction()) {
            void this.stopExternalPlayback().catch(() => undefined);
        } else if (this.hasPlaybackPosition()) {
            void this.resumeVod(vodItem);
        } else {
            void this.playVod(vodItem);
        }
    }

    stopExternalPlayback(): Promise<void> {
        return this.externalPlayback.closeSession(
            this.matchedExternalPlayback()
        );
    }

    closeInlinePlayer(): void {
        this.inlinePlayback.set(null);
        this.positionWriter.reset();
    }

    private readonly miniPlayer = inject(MiniPlayerService);

    /**
     * Before the page's own Back. With the mini player on, the player stays
     * until the route goes, so a playing title can move into the window.
     */
    closeBeforeLeaving(): void {
        if (!this.miniPlayer.enabled()) this.closeInlinePlayer();
    }

    private readonly positionWriter = createInlinePlaybackPositionWriter({
        playback: this.inlinePlayback,
        save: (playlistId, position) =>
            this.playbackPositions.savePlaybackPosition(playlistId, position),
        onSaved: (position) => this.positions.track(position),
        // The route effect closes the player after the route has moved on.
        ownerKey: () =>
            `${this.xtreamStore.currentPlaylist()?.id}:${this.bindings()?.vodId()}`,
    });

    /**
     * @returns whether `currentTime` can be believed yet — see the writer's
     * resume latch. Multi-source reads the same answer before carrying a
     * timecode to another source.
     */
    handleInlineTimeUpdate(event: PlaybackPositionUpdate): boolean {
        return this.positionWriter.handleTimeUpdate(event);
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        request.trackLaunch(
            this.launchExternal(request.playback, request.player)
        );
    }

    /**
     * Hands the playback to MPV or VLC regardless of the configured player
     * (the inline player's fallback), owned and settled like a regular
     * external start.
     */
    launchExternal(
        playback: ResolvedPortalPlayback,
        player: ExternalPlayerName
    ): Promise<ExternalPlayerSession | void> {
        const routeIdentity = this.externalLaunchOwner.captureRoute();
        this.bindings()?.supersedePendingSwitch();
        const generation = ++this.startGeneration;
        this.externalLaunch.claim(playback, generation);
        const launch = this.portalPlayer.openExternalPlayback(playback, player);
        void this.settleExternalLaunch(
            generation,
            () => this.externalLaunchOwner.ownsRoute(routeIdentity),
            launch
        );
        return launch;
    }

    /**
     * Retires every stored-position read still in flight. A row written
     * since (the manual watched toggle) must not be overwritten by the older
     * answer that read started from.
     */
    discardPendingPositionLoads(): void {
        this.positions.discardPendingLoads();
    }

    /** The route copy's row is in hand; fails closed while a read is in flight. */
    readonly positionLoaded = this.positions.loaded;

    loadPosition(playlistId: string, vodId: number): Promise<void> {
        return this.positions.load(playlistId, vodId, () =>
            this.playbackPositions.getPlaybackPosition(playlistId, vodId, 'vod')
        );
    }

    /**
     * The single inline-vs-external fork. Public so multi-source can switch
     * the playing source through exactly the same path a normal Play takes —
     * a second, parallel start path is how the two drift apart.
     *
     * For an inline switch this is a single `.set()` on a signal the host
     * template already renders through `@if`, so the player component and its
     * engine survive and simply re-seek to `playback.startTime`.
     */
    /** Bumped by every start; only the newest may launch after its close. */
    private startGeneration = 0;

    /**
     * Starts still between the click and `inlinePlayback` / the external
     * launch (closing the previous player is a round-trip). The watched
     * toggle waits them out: a row written inside that window would be
     * overwritten by the new player's first position tick.
     */
    private readonly pendingStart = createPendingPlaybackStart<
        number | undefined
    >();
    readonly playbackStartPending = computed(() =>
        this.pendingStart.isPendingFor(this.bindings()?.vodId())
    );
    /** The copies whose rows resets are still clearing: the page can move on and come back. */
    readonly pendingResets = signal<readonly VodResetTarget[]>([]);
    /**
     * A reset still writing for the copy the page acts on: a start meanwhile
     * would resume from the row being cleared. Another movie shown on the
     * reused page meanwhile is not held up by it.
     */
    readonly resetPending = computed(() =>
        hasVodResetTarget(
            this.pendingResets(),
            this.bindings()?.resetTarget?.()
        )
    );
    /** No start may begin: a launch awaits the player or a reset is in flight. */
    readonly startBlocked = computed(
        () => this.isExternalLaunchPending() || this.resetPending()
    );

    async startResolvedPlayback(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean = () => true,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        if (
            this.externalLaunch.pendingGeneration() !== null ||
            this.resetPending()
        ) {
            return false;
        }
        const runningSession = runningExternalSession(
            this.externalPlayback.activeSession(),
            this.externalLaunchOwner.retained(),
            this.matchedExternalPlayback()
        );
        // A still-opening process has no exact closer yet. Denying this
        // replacement must not supersede that launch generation, or its late
        // successful result would be closed even though nothing replaced it.
        if (runningSession && !runningSession.canClose) {
            return false;
        }

        const generation = ++this.startGeneration;
        const startId = this.pendingStart.begin(this.bindings()?.vodId());
        try {
            // A switch REPLACES what is playing. With MPV or VLC and instance
            // reuse off, the backend spawns a second detached player
            // otherwise — both sources keep running and Stop owns only the
            // newer one.
            const previousPlayerClosed = await closeRunningExternalSession(
                runningSession,
                (session) => this.externalPlayback.closeSession(session),
                (message, error) => this.logger.warn(message, error)
            );

            // Closing is a round-trip, and a second pick across it would
            // otherwise reach this line too: both would have seen the same
            // session, closed it once, and then launched independently — two
            // detached players again, the older one holding a source the user
            // has moved on from.
            if (
                !previousPlayerClosed ||
                generation !== this.startGeneration ||
                !isCurrent()
            ) {
                return false;
            }

            // Same movie, different source: still a view.
            this.recordRecentItem(playback.streamUrl, {
                xtreamId: this.bindings()?.vodId() ?? NaN,
                contentType: 'movie',
                backdropUrl: this.bindings()?.vodInfo()?.backdrop_path?.[0],
                playedContent: xtreamPlayedDetail(
                    this.bindings()?.vodInfo(),
                    playback.title,
                    playback.thumbnail
                ),
            });
            return await this.applyPlayback(playback, isCurrent, player);
        } finally {
            this.pendingStart.settle(startId);
        }
    }

    private startPlayback(
        playback: ResolvedPortalPlayback,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        return startRouteOwnedPlayback(this.externalLaunchOwner, (isCurrent) =>
            this.startResolvedPlayback(playback, isCurrent, player)
        );
    }

    /** `player` forces MPV/VLC regardless of the configured player. */
    private async applyPlayback(
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean = () => true,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        // EVERY start claims the generation, not just the switch path. Play,
        // Resume and Restart reach here directly, and a switch still waiting
        // on its `closeSession` would otherwise pass the check afterwards and
        // launch on top of what the user just chose.
        const generation = ++this.startGeneration;
        this.positionWriter.reset();
        if (!player && this.portalPlayer.isEmbeddedPlayer()) {
            this.inlinePlayback.set(playback);
            this.externalLaunch.release();
            return true;
        }

        this.closeInlinePlayer();
        this.externalLaunch.claim(playback, generation);
        const launch = player
            ? this.portalPlayer.openExternalPlayback(playback, player)
            : this.portalPlayer.openResolvedPlayback(playback, true);
        return await this.settleExternalLaunch(generation, isCurrent, launch);
    }

    private async settleExternalLaunch(
        generation: number,
        isCurrent: () => boolean,
        launch: Promise<ExternalPlayerSession | void>
    ): Promise<boolean> {
        return await settleOwnedExternalLaunch({
            launch,
            owns: () => generation === this.startGeneration && isCurrent(),
            close: (session) => this.externalPlayback.closeSession(session),
            warnCloseFailure: (error) =>
                this.logger.warn(
                    'Closing a superseded external player failed.',
                    error
                ),
            reportLaunchFailure: (error) =>
                this.bindings()?.reportExternalLaunchFailure?.(error),
            clearPending: () => this.externalLaunch.clearPending(generation),
            clearOwnership: () =>
                this.externalLaunch.clearOwnership(generation),
        });
    }
}
