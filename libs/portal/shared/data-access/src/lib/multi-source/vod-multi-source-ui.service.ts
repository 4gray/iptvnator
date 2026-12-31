import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { NotificationService } from '@iptvnator/services/notifications';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import {
    reportsPlaybackFailures,
    type ExternalPlayerSession,
    type PlaybackPositionData,
    type PlaybackPositionUpdate,
    type PlayerContentInfo,
    type ResolvedPortalPlayback,
    type VodSourceCandidate,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';
import {
    createPrimaryActionPosition,
    formatPlaybackPosition,
    isResumablePosition,
} from './vod-primary-action-position';

/** One copy as positions are keyed. */
export interface VodCopyKey {
    readonly playlistId: string;
    readonly contentId: number;
}

/** What a movie page tells about its own copy and its player. */
export interface VodMultiSourceUiBindings {
    readonly routePlaylistId: Signal<string | undefined>;
    readonly routeContentId: Signal<number>;
    readonly inlinePlayback: Signal<ResolvedPortalPlayback | null>;
    /** The MPV/VLC session on the page's copy or on another one it started. */
    readonly externalPlayback: Signal<ExternalPlayerSession | null>;
    /** The stored position of the page's own copy. */
    readonly routePosition: Signal<PlaybackPositionData | null>;
    /** The last position seen, whichever copy produced it. */
    readonly livePosition: Signal<PlaybackPositionData | null>;
    /** False while the engine is still on its way to the resume point. */
    readonly acceptTimeUpdate: (event: PlaybackPositionUpdate) => boolean;
}

/**
 * A movie page's multi-source concerns, for the Xtream and the Stalker one.
 *
 * Everything here answers one of two questions: what is TRUE about playback
 * right now, and what does the primary button act on. Both are easy to get
 * subtly wrong — the controller's "active source" means selected rather than
 * playing, and positions are keyed per (playlist, stream) so the row the page
 * loaded is not necessarily the one a click will start.
 *
 * Component-provided, like the host service whose session it reads.
 */
@Injectable()
export class VodMultiSourceUiService {
    private readonly multiSource = inject(VodMultiSourceHostService);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly settingsStore = inject(SettingsStore);
    private readonly notifications = inject(NotificationService);

    /** Bound once by the host component. */
    private readonly bindings = signal<VodMultiSourceUiBindings | null>(null);
    private readonly routePlaylistId = computed(() =>
        this.bindings()?.routePlaylistId()
    );
    private readonly routeContentId = computed(
        () => this.bindings()?.routeContentId() ?? NaN
    );
    private readonly inlinePlayback = computed(
        () => this.bindings()?.inlinePlayback() ?? null
    );
    private readonly externalPlayback = computed(
        () => this.bindings()?.externalPlayback() ?? null
    );

    bind(bindings: VodMultiSourceUiBindings): void {
        this.bindings.set(bindings);
    }

    /** True from a playback failure until something plays again. */
    private readonly playbackFailed = signal(false);

    /**
     * Cleared on every start; set by the first timeupdate.
     *
     * `inlinePlayback()` is the REQUEST to play — it is non-null while the
     * engine is still opening the stream, and stays non-null after it fails.
     * A timeupdate is the engine reporting that it is producing frames, which
     * is the only evidence the page has that something is really playing.
     */
    private readonly inlineTimeSeen = signal(false);

    /**
     * Whether a stream is on screen right now.
     *
     * The Playing mark on a copy is a claim about the present, and discovery
     * marks a source active the moment the page opens: long before anything
     * plays, and again after the player is closed. Gating the mark on this
     * keeps it from lying.
     */
    readonly playbackLive = computed(() => {
        if (this.inlinePlayback()) {
            return !this.playbackFailed() && this.inlineTimeSeen();
        }

        // The external player is a window of its own: once it is open the film
        // is on screen, and only 'launching' means it is not there yet.
        const status = this.externalPlayback()?.status;
        return status === 'opened' || status === 'playing';
    });

    /**
     * The source playing when it is NOT the route's own.
     *
     * Both halves of the comparison matter: a pinned copy can live in the
     * route's OWN playlist, and matching on playlist alone would call it "the
     * route source" — losing the Stop state and every position update for it.
     */
    readonly activeAlternativeSource = computed<PlayerContentInfo | null>(
        () => {
            const active = this.multiSource
                .sources()
                .find((source) => source.isActive);
            const routePlaylistId = this.routePlaylistId();

            if (
                !active ||
                (active.playlistId === routePlaylistId &&
                    active.contentId === this.routeContentId())
            ) {
                return null;
            }

            return {
                playlistId: active.playlistId,
                contentXtreamId: active.contentId,
                contentType: 'vod' as const,
            };
        }
    );

    private readonly primaryAction = createPrimaryActionPosition({
        sources: this.multiSource.sources,
        routePlaylistId: this.routePlaylistId,
        routeContentId: this.routeContentId,
        routePosition: computed(() => this.bindings()?.routePosition() ?? null),
        livePosition: computed(() => this.bindings()?.livePosition() ?? null),
        load: (source) => this.positionFor(source),
    });

    readonly hasPlaybackPosition = this.primaryAction.hasPosition;
    /**
     * The position the primary button acts on: the pinned copy's own row, or
     * the live one while that copy plays, otherwise the route copy's.
     */
    readonly primaryPosition = this.primaryAction.position;
    /** The copy whose row "Reset progress" clears: the one the button acts on. */
    readonly primaryTarget = computed<VodCopyKey | null>(() => {
        const pinned = this.primaryAction.foreignPin();
        if (pinned) {
            return {
                playlistId: pinned.playlistId,
                contentId: pinned.contentId,
            };
        }
        const playlistId = this.routePlaylistId();
        const contentId = this.routeContentId();
        return playlistId && Number.isFinite(contentId) && contentId > 0
            ? { playlistId, contentId }
            : null;
    });

    /**
     * The copy the page speaks of: the one a player holds, otherwise the one
     * Play would start. Null until discovery has published its list, and in
     * the PWA, which has none.
     */
    readonly currentSource = computed<VodSourceDescriptor | null>(() => {
        const sources = this.multiSource.sources();
        const active = sources.find((source) => source.isActive) ?? null;
        if (this.inlinePlayback() || this.externalPlayback()) {
            return active;
        }
        const target = this.primaryTarget();
        return (
            sources.find(
                (source) =>
                    source.playlistId === target?.playlistId &&
                    source.contentId === target.contentId
            ) ?? active
        );
    });

    /**
     * The version button beside Play: shown when the playlist that Play uses
     * lists the film more than once, and naming the copy Play starts.
     */
    readonly versions = computed(() => {
        const target = this.primaryTarget();
        const copies = this.multiSource
            .sources()
            .filter((source) => source.playlistId === target?.playlistId);
        return copies.length > 1
            ? {
                  count: copies.length,
                  quality: copies.find(
                      (source) => source.contentId === target?.contentId
                  )?.quality,
              }
            : null;
    });

    /** After the pinned copy's row was cleared: Play, until it plays again. */
    forgetPinnedPosition(): void {
        this.primaryAction.forgetPinnedPosition();
    }

    formatPosition(): string {
        return formatPlaybackPosition(this.primaryAction.position());
    }

    /**
     * Where a specific source was last watched.
     *
     * Positions are keyed by (playlist, stream), so a pinned alternative has
     * its own row — the one this page loaded belongs to the route's copy.
     */
    readonly positionFor = (
        source: VodSourceCandidate | VodSourceDescriptor
    ): Promise<PlaybackPositionData | null> =>
        this.playbackPositions.getPlaybackPosition(
            source.playlistId,
            source.contentId,
            'vod'
        );

    /**
     * The seconds a pinned play should resume from — `null` once the copy has
     * been watched through, so a row the button offers as Play does not seek
     * back to where it ended.
     */
    readonly resumeSecondsFor = async (
        source: VodSourceCandidate
    ): Promise<number | null> => {
        const position = await this.positionFor(source);
        return isResumablePosition(position)
            ? (position?.positionSeconds ?? null)
            : null;
    };

    /** The pinned copy the primary button starts, if not the route's own. */
    readonly pinnedCopy = this.primaryAction.foreignPin;

    /** True when the primary button acts on a pinned copy, not the route's. */
    readonly primaryIsPinnedCopy = computed(
        () => this.primaryAction.foreignPin() !== null
    );

    /**
     * Only the built-in web players raise a playback diagnostic, so on MPV,
     * VLC or Embedded MPV nothing would ever call `onPlaybackFailed()`. The
     * toggle is hidden there rather than left promising a switch that cannot
     * happen.
     */
    readonly autoFailoverSupported = computed(() =>
        reportsPlaybackFailures(this.settingsStore.player?.())
    );

    /** A new stream is starting: nothing yet vouches for it. */
    beginPlayback(): void {
        this.playbackFailed.set(false);
        this.inlineTimeSeen.set(false);
    }

    /** Route reuse — the previous movie's evidence must not carry over. */
    reset(): void {
        this.inlineTimeSeen.set(false);
    }

    playFromSource(sourceId: string): void {
        // Only once the switch actually starts something. A source picked off
        // the error screen that cannot be resolved leaves the diagnostic up,
        // and clearing eagerly would have the list claim playback again.
        void this.multiSource.play(sourceId).then((switched) => {
            if (switched) {
                this.playbackFailed.set(false);
            }
        });
    }

    pinSource(sourceId: string): void {
        void this.multiSource.togglePin(sourceId);
    }

    checkSource(sourceId: string): void {
        void this.multiSource.check(sourceId);
    }

    setAutoFailover(enabled: boolean): void {
        // `updateSettings` patches memory first and REJECTS if the write
        // fails, so without this the toggle looks saved, reverts on restart,
        // and the rejection surfaces only as an unhandled promise.
        this.settingsStore
            .updateSettings({ vodAutoFailover: enabled })
            .catch(() =>
                this.notifications.error('SETTINGS.SETTINGS_SAVE_FAILED')
            );
    }

    /**
     * A source failed. With auto-failover on we move to the best untried
     * source and ANNOUNCE it; otherwise the player's own error overlay — which
     * is already showing the alternatives — is left to do its job.
     */
    async onPlaybackFailed(): Promise<void> {
        // The error screen is up: nothing is playing from anywhere until a
        // source actually starts again.
        this.playbackFailed.set(true);
        const notice = await this.multiSource.failover();
        if (!notice) {
            return;
        }

        const undo = {
            labelKey: 'PORTALS.MULTI_SOURCE.UNDO',
            run: () => this.undoFailover(),
        };
        this.notifications.info(
            notice.audioMayDiffer
                ? 'PORTALS.MULTI_SOURCE.SWITCHED_TO_AUDIO_MAY_DIFFER'
                : 'PORTALS.MULTI_SOURCE.SWITCHED_TO',
            { playlist: notice.playlistName },
            { action: undo }
        );
    }

    /** Return to the source that was playing before the automatic switch. */
    private undoFailover(): void {
        const previousId = this.multiSource.previousSourceId();
        if (previousId) {
            void this.multiSource.play(previousId);
        }
    }

    handleInlineTimeUpdate(event: PlaybackPositionUpdate): void {
        // The engine is producing time, so whatever failed before is over.
        this.playbackFailed.set(false);
        this.inlineTimeSeen.set(true);
        const settled = this.bindings()?.acceptTimeUpdate(event) === true;

        // Ahead of the service's 15s persistence throttle, so a source switch
        // resumes from where playback actually is rather than up to 15s back.
        //
        // Until the engine has finished seeking to the resume point it reports
        // ~0, and that is not where the film is — it is where it has not got
        // to yet. Feeding it to multi-source would make a switch or a failure
        // during those first seconds restart the movie from the beginning, so
        // the position we asked the engine for stands in until it arrives.
        this.multiSource.reportPosition(
            settled
                ? event.currentTime
                : (this.inlinePlayback()?.startTime ?? 0)
        );
    }
}
