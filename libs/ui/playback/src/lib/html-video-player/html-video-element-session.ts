import { createDevLogger } from '@iptvnator/shared/interfaces';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';
import type { WebVideoTimeline } from '../player-controls/web-video-controls.media-helpers';

const debugHtmlPlayer = createDevLogger('HtmlVideoPlayer');

/** `MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED`; the video itself has no error. */
const SOURCE_NOT_SUPPORTED = { code: 4 };

export interface HtmlVideoElementSessionConfig {
    video: HTMLVideoElement;
    getChannelUrl: () => string | undefined;
    getStartTime: () => number;
    /** A catch-up archive's timeline: positions and resume on its clock. */
    timeline?: () => WebVideoTimeline | null;
    /** Applies the resume point; defaults to seeking the element. */
    resumeAt?: (
        seconds: number,
        seekElement: (seconds: number) => void
    ) => void;
    /** Whether the engine knows a fixed end; see `isFiniteWebSource`. */
    isFiniteSource?: () => boolean;
    emitPlaybackIssue: (issue: PlaybackDiagnostic | null) => void;
    emitTimeUpdate: (value: PlayerTimeUpdate) => void;
    emitPlaybackEnded: () => void;
    emitPlaybackStarted?: () => void;
}

export class HtmlVideoElementSession {
    private attached = false;
    private waitingForFrame = false;

    private readonly handleNativePlaybackError = (): void => {
        this.reportPlaybackError(this.config.video.error);
    };

    /** A `<source>` that cannot load reports only on itself, not the video. */
    private readonly handleSourceError = (event: Event): void => {
        if (event.target instanceof HTMLSourceElement) {
            this.reportPlaybackError(SOURCE_NOT_SUPPORTED);
        }
    };

    private reportPlaybackError(error: Pick<MediaError, 'code'> | null): void {
        const video = this.config.video;
        // A first frame may have arrived before the first timeupdate.
        this.confirmFirstFrame();
        this.waitingForFrame = false;
        // A failed seek never ticks; recovery resumes from its target.
        if (video.seeking) this.handleTimeUpdate();
        const url = this.config.getChannelUrl() ?? video.currentSrc;
        this.config.emitPlaybackIssue(
            classifyNativePlaybackIssue(
                error,
                createPlaybackSourceMetadata({
                    url,
                    player: InlinePlaybackPlayer.Html5,
                })
            )
        );
    }

    private readonly handlePlaying = (): void => {
        this.clearPlaybackIssue();
        // Chromium can fire playing, then fail to decode native HLS at time
        // zero. Keep the one-shot engine retry available in that gap (#1959).
        const { video } = this.config;
        this.waitingForFrame =
            video.videoWidth > 0 &&
            !video.currentSrc.startsWith('blob:') &&
            this.beforeFirstFrame();
        if (!this.waitingForFrame) this.config.emitPlaybackStarted?.();
    };

    private beforeFirstFrame(): boolean {
        const { video } = this.config;
        if (video.currentTime > 0) return false;
        try {
            return video.getVideoPlaybackQuality?.().totalVideoFrames === 0;
        } catch {
            return false;
        }
    }

    private confirmFirstFrame(): void {
        if (this.waitingForFrame && !this.beforeFirstFrame()) {
            this.waitingForFrame = false;
            this.config.emitPlaybackStarted?.();
        }
    }

    private readonly clearPlaybackIssue = (): void => {
        this.config.emitPlaybackIssue(null);
    };

    private readonly handleVolumeChange = (): void => {
        const currentVolume = this.config.video.volume;
        debugHtmlPlayer('Volume changed to:', currentVolume);
        localStorage.setItem('volume', currentVolume.toString());
    };

    private readonly handleLoadedMetadata = (): void => {
        this.waitingForFrame = false;
        const seekElement = (seconds: number) => {
            this.config.video.currentTime = seconds;
        };
        const startTime = this.config.getStartTime();
        if (this.config.resumeAt) {
            this.config.resumeAt(startTime, seekElement);
        } else if (startTime > 0) {
            seekElement(startTime);
        }
    };

    private readonly handleTimeUpdate = (): void => {
        const video = this.config.video;
        this.confirmFirstFrame();
        const archive = this.config.timeline?.();
        this.config.emitTimeUpdate({
            currentTime: archive?.position() ?? video.currentTime,
            duration: archive?.duration() ?? video.duration,
            playing: !video.paused && !video.seeking,
            ...(this.config.isFiniteSource?.() ? { finiteSource: true } : {}),
        });
    };

    private readonly handlePlaybackEnded = (): void => {
        this.config.emitPlaybackEnded();
    };

    private readonly listeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['volumechange', this.handleVolumeChange],
        ['loadedmetadata', this.handleLoadedMetadata],
        ['timeupdate', this.handleTimeUpdate],
        ['error', this.handleNativePlaybackError],
        ['loadeddata', this.clearPlaybackIssue],
        ['playing', this.handlePlaying],
        ['ended', this.handlePlaybackEnded],
    ];

    constructor(private readonly config: HtmlVideoElementSessionConfig) {}

    attach(): void {
        if (this.attached) {
            return;
        }
        this.attached = true;
        for (const [event, listener] of this.listeners) {
            this.config.video.addEventListener(event, listener);
        }
        // Error events do not bubble, but the video sees them on the way down.
        this.config.video.addEventListener(
            'error',
            this.handleSourceError,
            true
        );
    }

    play(): void {
        const playPromise = this.config.video.play();
        if (playPromise === undefined) {
            return;
        }

        // Autoplay failures are surfaced by the surrounding player UI. Caption
        // state is owned by WebVideoSourceTracks, which tracks the active
        // source engine instead of guessing once when playback starts.
        void playPromise.catch(() => undefined);
    }

    destroy(): void {
        if (!this.attached) {
            return;
        }
        this.attached = false;
        this.waitingForFrame = false;
        for (const [event, listener] of this.listeners) {
            this.config.video.removeEventListener(event, listener);
        }
        this.config.video.removeEventListener(
            'error',
            this.handleSourceError,
            true
        );
    }
}
