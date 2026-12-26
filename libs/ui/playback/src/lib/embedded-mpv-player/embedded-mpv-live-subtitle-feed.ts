import type { EmbeddedMpvAudioAheadEvent } from '@iptvnator/shared/interfaces';
import type { LiveSubtitleFeed } from '../live-subtitles/live-subtitle-feed';
import type { LiveSubtitleAudioFrame } from '../live-subtitles/live-subtitle-pcm-stage';
import { LIVE_SUBTITLE_SAMPLE_RATE } from '@iptvnator/playback/util';

export type EmbeddedMpvLiveSubtitleBridge = Pick<
    Window['electron'],
    | 'setEmbeddedMpvAudioAhead'
    | 'onEmbeddedMpvAudioAhead'
    | 'setEmbeddedMpvPaused'
    | 'setEmbeddedMpvDucking'
>;

/** Playback this far from where the clock expected it was a seek. */
const SEEK_SECONDS = 1;
/** How long a pause of our own may take to show in the reported state. */
const PAUSE_SETTLE_MS = 1500;
/** Reports come five times a second, but not while sound is being read. */
const LONGEST_REPORT_GAP_SECONDS = 12;

/**
 * Embedded MPV as a source of live subtitles: the helper reads the sound
 * ahead of the playhead from mpv's own cache and reports where playback is.
 */
export class EmbeddedMpvLiveSubtitleFeed
    extends EventTarget
    implements LiveSubtitleFeed
{
    private position = 0;
    private speed = 1;
    private isPaused = false;
    /** `Date.now()` of the last report, or `null` before any. */
    private reportedAt: number | null = null;
    private pauseRequestedAt = 0;
    private end: number | null = null;
    private unsubscribe: (() => void) | null = null;

    constructor(
        private readonly sessionId: string,
        private readonly bridge: EmbeddedMpvLiveSubtitleBridge,
        /** The volume the viewer set, 0 to 1. */
        private readonly playerVolume: () => number = () => 1
    ) {
        super();
    }

    get volume(): number {
        return Math.max(0, Math.min(1, this.playerVolume()));
    }

    duck(level: number): void {
        void this.bridge
            .setEmbeddedMpvDucking?.(this.sessionId, level)
            .catch(() => undefined);
    }

    get currentTime(): number {
        if (this.reportedAt === null || this.isPaused) {
            return this.position;
        }
        const elapsed = (Date.now() - this.reportedAt) / 1000;
        return (
            this.position +
            Math.min(elapsed, LONGEST_REPORT_GAP_SECONDS) * this.speed
        );
    }

    get paused(): boolean {
        return this.isPaused;
    }

    get endTime(): number | null {
        return this.end;
    }

    start(
        onAudio: (frame: LiveSubtitleAudioFrame) => void,
        onUnavailable: () => void
    ): void {
        this.unsubscribe =
            this.bridge.onEmbeddedMpvAudioAhead?.((event) => {
                if (event.sessionId !== this.sessionId) {
                    return;
                }
                if (event.type === 'clock') {
                    this.handleClock(event);
                } else if (event.type === 'audio') {
                    // A copy: the bytes need not start on a sample boundary.
                    const pcm = new Int16Array(event.pcm.slice().buffer);
                    this.end =
                        event.mediaTime +
                        pcm.length / LIVE_SUBTITLE_SAMPLE_RATE;
                    onAudio({ mediaTime: event.mediaTime, pcm });
                } else if (event.type === 'reloaded') {
                    this.end = null;
                    this.dispatchEvent(new Event('emptied'));
                } else {
                    onUnavailable();
                }
            }) ?? null;
        this.request(true);
    }

    restart(): void {
        this.request(true);
    }

    stop(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.request(false);
    }

    pause(): void {
        void this.setPaused(true);
    }

    play(): Promise<void> {
        return this.setPaused(false);
    }

    private async setPaused(paused: boolean): Promise<void> {
        this.position = this.currentTime;
        this.reportedAt = Date.now();
        this.isPaused = paused;
        this.pauseRequestedAt = Date.now();
        try {
            await this.bridge.setEmbeddedMpvPaused(this.sessionId, paused);
        } catch {
            // The session is gone; its player reports that.
        }
    }

    private request(enabled: boolean): void {
        void this.bridge
            .setEmbeddedMpvAudioAhead?.(this.sessionId, enabled)
            .catch(() => undefined);
    }

    private handleClock(
        event: Extract<EmbeddedMpvAudioAheadEvent, { type: 'clock' }>
    ): void {
        if (
            event.paused !== this.isPaused &&
            Date.now() - this.pauseRequestedAt < PAUSE_SETTLE_MS
        ) {
            // Sent before mpv carried out our own pause or play.
            return;
        }
        const jumped =
            this.reportedAt !== null &&
            Math.abs(event.positionSeconds - this.currentTime) > SEEK_SECONDS;
        const resumed = this.isPaused && !event.paused;
        this.position = event.positionSeconds;
        this.speed = event.speed;
        this.isPaused = event.paused;
        this.reportedAt = Date.now();
        if (jumped) {
            this.dispatchEvent(new Event('seeking'));
        }
        if (resumed) {
            this.dispatchEvent(new Event('play'));
        }
    }
}
