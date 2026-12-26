import type Artplayer from 'artplayer';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import type { WebVideoTimeline } from '../player-controls/web-video-controls.media-helpers';

export interface ArtPlayerVideoSessionConfig {
    player: Artplayer;
    sourceUrl: string;
    getStartTime: () => number;
    getDuration: () => number;
    /** A catch-up archive's timeline: positions and resume on its clock. */
    timeline?: () => WebVideoTimeline | null;
    /** Applies the resume point; defaults to seeking the player. */
    resumeAt?: (
        seconds: number,
        seekElement: (seconds: number) => void
    ) => void;
    persistSharedVolume: boolean;
    /** Whether the engine knows a fixed end; see `isFiniteWebSource`. */
    isFiniteSource?: () => boolean;
    emitPlaybackIssue: (issue: PlaybackDiagnostic | null) => void;
    emitTimeUpdate: (value: PlayerTimeUpdate) => void;
    emitPlaybackEnded: () => void;
    emitPlaybackStarted?: () => void;
}

/** Owns native video and ArtPlayer event listeners for one player instance. */
export class ArtPlayerVideoSession {
    private attached = false;
    private destroyed = false;

    private readonly handleNativePlaybackError = (): void => {
        const { player, sourceUrl } = this.config;
        // A failed seek never ticks; recovery resumes from its target.
        if (player.video.seeking) this.handleTimeUpdate();
        this.config.emitPlaybackIssue(
            classifyNativePlaybackIssue(
                player.video.error,
                createPlaybackSourceMetadata({
                    url: sourceUrl || player.video.currentSrc,
                    player: InlinePlaybackPlayer.ArtPlayer,
                })
            )
        );
    };

    private readonly handlePlaying = (): void => {
        this.clearPlaybackIssue();
        this.config.emitPlaybackStarted?.();
    };

    private readonly clearPlaybackIssue = (): void => {
        this.config.emitPlaybackIssue(null);
    };

    private readonly handleVolumeChange = (): void => {
        if (!this.config.persistSharedVolume) {
            return;
        }
        localStorage.setItem(
            'volume',
            this.config.player.video.volume.toString()
        );
    };

    private readonly handlePlaybackEnded = (): void => {
        this.config.emitPlaybackEnded();
    };

    private readonly handleReady = (): void => {
        const seekElement = (seconds: number) => {
            this.config.player.seek = seconds;
        };
        const startTime = this.config.getStartTime();
        if (this.config.resumeAt) {
            this.config.resumeAt(startTime, seekElement);
        } else if (startTime > 0) {
            seekElement(startTime);
        }
    };

    private readonly handleTimeUpdate = (): void => {
        const player = this.config.player;
        this.config.emitTimeUpdate({
            currentTime:
                this.config.timeline?.()?.position() ?? player.currentTime,
            duration: this.config.getDuration(),
            playing: !player.video.paused && !player.video.seeking,
            ...(this.config.isFiniteSource?.() ? { finiteSource: true } : {}),
        });
    };

    private readonly nativeListeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['error', this.handleNativePlaybackError],
        ['loadeddata', this.clearPlaybackIssue],
        ['playing', this.handlePlaying],
        ['volumechange', this.handleVolumeChange],
        ['ended', this.handlePlaybackEnded],
    ];

    constructor(private readonly config: ArtPlayerVideoSessionConfig) {}

    attach(): void {
        if (this.attached || this.destroyed) {
            return;
        }

        this.attached = true;
        for (const [event, listener] of this.nativeListeners) {
            this.config.player.video.addEventListener(event, listener);
        }
        this.config.player.on('ready', this.handleReady);
        this.config.player.on('video:timeupdate', this.handleTimeUpdate);
    }

    destroy(): void {
        if (!this.attached || this.destroyed) {
            return;
        }

        this.destroyed = true;
        this.attached = false;
        for (const [event, listener] of this.nativeListeners) {
            this.config.player.video.removeEventListener(event, listener);
        }
        this.config.player.off('ready', this.handleReady);
        this.config.player.off('video:timeupdate', this.handleTimeUpdate);
    }
}
