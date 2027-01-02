import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { type WritableSignal, computed, signal } from '@angular/core';
import type { NotificationService } from '@iptvnator/services/notifications';
import type { TranslateService } from '@ngx-translate/core';
import {
    type Logger,
    type PortalPlaybackPositions,
    type InlinePlaybackPositionWriter,
    type PortalPlayer,
    createInlinePlaybackPositionWriter,
    createPendingPlaybackStart,
} from '@iptvnator/portal/shared/util';
import type { PlaybackFallbackRequest } from '@iptvnator/ui/playback';
import {
    PlaybackPositionData,
    PlaybackPositionUpdate,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PendingExternalLaunch } from './stalker-vod-detail-actions';
import type { StalkerVodSourcesHost } from './stalker-vod-sources/stalker-vod-sources.service';

interface StalkerVodPlaybackControllerConfig {
    inlinePlayback: WritableSignal<ResolvedPortalPlayback | null>;
    selectedVodPosition: WritableSignal<PlaybackPositionData | null>;
    playbackPositions: PortalPlaybackPositions;
    portalPlayer: PortalPlayer;
    notifications: NotificationService;
    translateService: TranslateService;
    logger: Logger;
    playbackErrorLogMessage: string;
    playbackOwnerKey?: () => string;
    /** False for the position of a copy in another source, which has its own row. */
    tracksPosition?: (position: PlaybackPositionData) => boolean;
}

export class StalkerVodPlaybackController {
    /**
     * The start still waiting on the portal between the click and playback,
     * keyed by its owner: a stale resolution for the previous item must not
     * hold the next item's watched toggle hostage.
     */
    private readonly pendingStart = createPendingPlaybackStart<
        string | undefined
    >();
    readonly playbackStartPending = computed(() =>
        this.pendingStart.isPendingFor(this.config.playbackOwnerKey?.())
    );

    /** The page left `owner`: a start it still resolves no longer holds a return to it. */
    retirePendingStart(owner: string | undefined): void {
        this.pendingStart.retire(owner);
    }
    /**
     * The shared writer, with its resume latch: a resuming engine reports
     * ~0 before it reaches `startTime`, and saving that would overwrite the
     * position being resumed from.
     */
    private readonly positionWriter: InlinePlaybackPositionWriter;
    private loadSelectedVodPositionRequestId = 0;
    private playbackRequestId = 0;

    constructor(private readonly config: StalkerVodPlaybackControllerConfig) {
        this.positionWriter = createInlinePlaybackPositionWriter({
            playback: config.inlinePlayback,
            save: (playlistId, position) =>
                config.playbackPositions.savePlaybackPosition(
                    playlistId,
                    position
                ),
            onSaved: (position) => {
                if (config.tracksPosition?.(position) !== false) {
                    config.selectedVodPosition.set(position);
                }
            },
            // A held position flushed after the page moved on must not
            // become the next movie's resume point.
            ownerKey: () => config.playbackOwnerKey?.() ?? null,
        });
    }

    /**
     * An explicit launch as one of this controller's starts: it supersedes
     * an earlier start and is dropped once a later one begins.
     */
    beginPendingStart(): PendingExternalLaunch {
        const currentProfile = this.captureProfileOwner();
        let requestId = ++this.playbackRequestId;
        const playbackOwnerKey = this.config.playbackOwnerKey?.();
        const startId = this.pendingStart.begin(playbackOwnerKey);
        return {
            settle: () => this.pendingStart.settle(startId),
            isCurrent: () =>
                currentProfile() &&
                this.isPlaybackRequestCurrent(requestId, playbackOwnerKey),
            rebase: () => {
                requestId = this.playbackRequestId;
            },
        };
    }

    /** How copies of the movie in other sources use this player. */
    sourcesHost(): Omit<StalkerVodSourcesHost, 'item' | 'playlist'> {
        return {
            inlinePlayback: this.config.inlinePlayback,
            position: this.config.selectedVodPosition,
            beginStart: () => this.beginPendingStart(),
            mount: (playback) => {
                this.positionWriter.reset();
                this.config.inlinePlayback.set(playback);
            },
            closeInlinePlayer: () => this.closeInlinePlayer(),
        };
    }

    async startVodPlayback(
        resolvePlayback: () => Promise<ResolvedPortalPlayback>
    ): Promise<void> {
        const currentProfile = this.captureProfileOwner();
        const requestId = ++this.playbackRequestId;
        const usesEmbeddedPlayer = this.config.portalPlayer.isEmbeddedPlayer();
        const playbackOwnerKey = this.config.playbackOwnerKey?.();
        const startId = this.pendingStart.begin(playbackOwnerKey);
        try {
            const playback = await resolvePlayback();
            if (
                !currentProfile() ||
                !this.isPlaybackRequestCurrent(requestId, playbackOwnerKey)
            ) {
                return;
            }

            this.positionWriter.reset();
            if (usesEmbeddedPlayer) {
                this.config.inlinePlayback.set(playback);
                return;
            }

            this.closeInlinePlayer();
            void this.config.portalPlayer.openResolvedPlayback(playback, true);
        } catch (error) {
            if (
                !currentProfile() ||
                !this.isPlaybackRequestCurrent(requestId, playbackOwnerKey)
            ) {
                return;
            }
            this.config.logger.error(
                this.config.playbackErrorLogMessage,
                error
            );
            this.config.notifications.error(
                error instanceof Error && error.message === 'nothing_to_play'
                    ? 'PORTALS.CONTENT_NOT_AVAILABLE'
                    : 'PORTALS.PLAYBACK_ERROR'
            );
        } finally {
            this.pendingStart.settle(startId);
        }
    }

    /** Retires a stored-position read still in flight (a row was written since). */
    discardPendingPositionLoad(): void {
        this.loadSelectedVodPositionRequestId++;
    }

    /**
     * Whether `selectedVodPosition` is the stored row rather than the
     * placeholder shown while the read is in flight. Fails closed: a read
     * that never lands keeps the watched toggle off rather than guessing.
     */
    readonly positionLoaded = signal(false);

    async loadSelectedVodPosition(
        playlistId: string,
        vodId: number
    ): Promise<void> {
        const currentProfile = this.captureProfileOwner();
        const requestId = ++this.loadSelectedVodPositionRequestId;
        this.positionLoaded.set(false);

        if (!playlistId || !Number.isFinite(vodId)) {
            this.config.selectedVodPosition.set(null);
            return;
        }

        const position =
            await this.config.playbackPositions.getPlaybackPosition(
                playlistId,
                vodId,
                'vod'
            );
        if (
            !currentProfile() ||
            requestId !== this.loadSelectedVodPositionRequestId
        ) {
            return;
        }

        this.config.selectedVodPosition.set(position ?? null);
        this.positionLoaded.set(true);
    }

    handleInlineTimeUpdate(event: PlaybackPositionUpdate): void {
        this.positionWriter.handleTimeUpdate(event);
    }

    closeInlinePlayer(): void {
        this.playbackRequestId += 1;
        this.config.inlinePlayback.set(null);
        this.positionWriter.reset();
    }

    private captureProfileOwner(): () => boolean {
        const requireProfile = capturePersonalScopeGuard();
        return () => {
            try {
                requireProfile();
                return true;
            } catch {
                return false;
            }
        };
    }

    private isPlaybackRequestCurrent(
        requestId: number,
        playbackOwnerKey: string | undefined
    ): boolean {
        return (
            requestId === this.playbackRequestId &&
            (this.config.playbackOwnerKey === undefined ||
                this.config.playbackOwnerKey() === playbackOwnerKey)
        );
    }

    showCopyNotification(): void {
        this.config.notifications.success('PORTALS.STREAM_URL_COPIED');
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.config.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        void launch;
    }
}
