import type { ArchiveSeekSource } from '@iptvnator/shared/interfaces';
import type { WebVideoTimeline } from '../player-controls/web-video-controls.media-helpers';

export interface MpegTsArchiveDeps {
    /** The archive of the current playback, or null when it has none. */
    readonly source: () => ArchiveSeekSource | null;
    /** The element the session plays into, or null while it plays nothing. */
    readonly video: () => HTMLVideoElement | null;
    /** Reopens the session on another URL; `play` keeps a paused player paused. */
    readonly reopen: (url: string, play: boolean) => void;
}

/** Below this, a reopened stream starts close enough to the target. */
const SKIP_THRESHOLD_SECONDS = 0.5;

const SKIP_EVENTS = ['progress', 'canplay', 'timeupdate'] as const;

/**
 * Seeking for an MPEG-TS catch-up archive (`ArchiveSeekSource`).
 *
 * mpegts.js can't seek raw MPEG-TS past what it has buffered, and only
 * buffers a few minutes ahead, so the archive "ends" after those minutes on
 * the seek bar. This timeline spans the whole archive instead: a seek inside
 * the buffered part moves the element, any other seek reopens the stream at
 * the closest earlier start the provider serves and skips the remainder
 * once data arrives. Position and duration are reported on the archive's
 * clock: offset of the open stream plus the element's time.
 */
export class MpegTsArchiveTimeline implements WebVideoTimeline {
    private offsetSeconds = 0;
    /** True while a seek reopens the stream, so `opened` keeps the resume. */
    private reopening = false;
    /** True until the player's resume point is applied to a new stream. */
    private resumePending = false;
    private pendingSkip: { video: HTMLVideoElement; seconds: number } | null =
        null;

    constructor(private readonly deps: MpegTsArchiveDeps) {}

    /** The timeline while the session plays an archive URL, else null. */
    active(): WebVideoTimeline | null {
        return this.source() && this.deps.video() ? this : null;
    }

    /** Called for every stream the session opens. */
    opened(url: string): void {
        this.clearPendingSkip();
        this.resumePending = !this.reopening;
        const source = this.source();
        const index = source?.urls.indexOf(url) ?? -1;
        this.offsetSeconds =
            source && index > 0 ? index * source.stepSeconds : 0;
    }

    position(): number {
        const local =
            this.pendingSkip?.seconds ?? this.deps.video()?.currentTime ?? 0;
        return this.offsetSeconds + local;
    }

    duration(): number {
        return this.source()?.durationSeconds ?? Number.NaN;
    }

    seekTo(seconds: number): void {
        const source = this.source();
        const video = this.deps.video();
        if (!source || !video || !Number.isFinite(seconds)) return;
        const target = Math.max(
            0,
            Math.min(seconds, source.durationSeconds - 1)
        );
        const local = target - this.offsetSeconds;
        if (local >= 0 && bufferedEndAt(video, local) >= local) {
            this.clearPendingSkip();
            video.currentTime = local;
            return;
        }
        const index = Math.min(
            source.urls.length - 1,
            Math.floor(target / source.stepSeconds)
        );
        this.reopening = true;
        try {
            this.deps.reopen(source.urls[index], !video.paused);
        } finally {
            this.reopening = false;
        }
        const reopened = this.deps.video();
        const skip = target - index * source.stepSeconds;
        if (reopened && skip > SKIP_THRESHOLD_SECONDS) {
            this.skipOnceLoaded(reopened, skip);
        }
    }

    /**
     * Applies the player's resume point. For an archive it is on the
     * archive clock and applies once per stream the player opened, not
     * again for each reopen a seek causes; otherwise the element seeks.
     */
    resumeAt(seconds: number, seekElement: (seconds: number) => void): void {
        const pending = this.resumePending;
        this.resumePending = false;
        const active = this.active();
        if (seconds <= 0 || (active && !pending)) return;
        if (active) this.seekTo(seconds);
        else seekElement(seconds);
    }

    destroy(): void {
        this.clearPendingSkip();
        this.resumePending = false;
        this.offsetSeconds = 0;
    }

    private source(): ArchiveSeekSource | null {
        const source = this.deps.source();
        return source &&
            source.urls.length > 0 &&
            source.durationSeconds > 0 &&
            source.stepSeconds > 0
            ? source
            : null;
    }

    /**
     * Moves to `seconds` once the reopened stream has buffered that far:
     * mpegts.js answers a seek past its buffer by flushing it, so the skip
     * waits for the data instead of seeking ahead of it.
     */
    private skipOnceLoaded(video: HTMLVideoElement, seconds: number): void {
        this.pendingSkip = { video, seconds };
        for (const event of SKIP_EVENTS) {
            video.addEventListener(event, this.applyPendingSkip);
        }
    }

    private readonly applyPendingSkip = (): void => {
        const pending = this.pendingSkip;
        if (
            !pending ||
            bufferedEndAt(pending.video, pending.seconds) < pending.seconds
        ) {
            return;
        }
        this.clearPendingSkip();
        try {
            pending.video.currentTime = pending.seconds;
        } catch {
            // The element may be changing source again.
        }
    };

    private clearPendingSkip(): void {
        const video = this.pendingSkip?.video;
        for (const event of SKIP_EVENTS) {
            video?.removeEventListener(event, this.applyPendingSkip);
        }
        this.pendingSkip = null;
    }
}

/** End of the buffered range that contains `time`, or -1 when none does. */
function bufferedEndAt(video: HTMLVideoElement, time: number): number {
    const ranges = video.buffered;
    for (let index = 0; index < ranges.length; index += 1) {
        if (ranges.start(index) <= time + 0.5 && time <= ranges.end(index)) {
            return ranges.end(index);
        }
    }
    return -1;
}
