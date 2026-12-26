import type { LiveSubtitleClock } from './live-subtitle-feed';

/** A hold never lasts longer than the wanted lead plus this. */
const HOLD_SLACK_MS = 10_000;
/**
 * How long the lead may be missing before the picture is held: audio that
 * was buffered before the subtitles started is still being read then.
 */
const HOLD_DECIDE_MS = 1000;
/** No new audio for this long: the stream ended or stalled, waiting is vain. */
const HOLD_STALLED_MS = 4000;

/**
 * Holds a live picture back once, at the start of live subtitles, until the
 * audio read from the player's buffer is far enough ahead of the playhead:
 * a phrase can only be translated after it has been spoken in full, so
 * without that lead every subtitle would come seconds after its words.
 * Pausing does it: the players keep buffering a paused live stream, and
 * playback then stays that far behind the broadcast. A stream that already
 * has the lead (most HLS) is not held, and neither is a paused one. Pressing
 * play ends the hold early.
 */
export class LiveSubtitleHold {
    private state: 'pending' | 'holding' | 'done' = 'pending';
    private pendingSince: number | null = null;
    private startedAt = 0;
    private lastAudioEnd = 0;
    private audioGrewAt = 0;
    private readonly onPlay = () => {
        if (this.state === 'holding') {
            this.finish();
        }
    };

    constructor(
        private readonly video: LiveSubtitleClock,
        private readonly leadSeconds: number,
        private readonly now: () => number = () => Date.now()
    ) {}

    /**
     * Call on every tick with the media time the tapped audio reaches.
     * Returns the seconds still to wait while the picture is held.
     */
    update(audioEnd: number | null, isLive: boolean): number | null {
        if (this.state === 'done' || audioEnd === null) {
            return null;
        }
        const missing = this.leadSeconds - (audioEnd - this.video.currentTime);
        if (this.state === 'pending') {
            if (
                !isLive ||
                this.leadSeconds <= 0 ||
                missing < 0.5 ||
                this.video.paused
            ) {
                this.state = 'done';
                return null;
            }
            this.pendingSince ??= this.now();
            if (this.now() - this.pendingSince < HOLD_DECIDE_MS) {
                return null;
            }
            this.state = 'holding';
            this.startedAt = this.now();
            this.lastAudioEnd = audioEnd;
            this.audioGrewAt = this.startedAt;
            this.video.pause();
            // Registered after our own pause, so only a later play counts.
            this.video.addEventListener('play', this.onPlay);
            return missing;
        }
        const now = this.now();
        if (audioEnd > this.lastAudioEnd) {
            this.lastAudioEnd = audioEnd;
            this.audioGrewAt = now;
        }
        if (
            missing <= 0 ||
            now - this.audioGrewAt > HOLD_STALLED_MS ||
            now - this.startedAt > this.leadSeconds * 1000 + HOLD_SLACK_MS
        ) {
            this.release();
            return null;
        }
        return missing;
    }

    /** Ends a hold in progress and resumes playback. */
    release(): void {
        if (this.state !== 'holding') {
            this.state = 'done';
            return;
        }
        this.finish();
        void this.video.play().catch(() => undefined);
    }

    private finish(): void {
        this.state = 'done';
        this.video.removeEventListener('play', this.onPlay);
    }
}
