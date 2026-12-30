/** Watch live streams that report playing without advancing video. */
export class NativeLiveStall {
    motionObserved = false;
    get hasFrameEvidence() {
        return this.lastFrames !== undefined && this.lastFrames > 0;
    }
    private lastTime = 0;
    private lastClock = 0;
    private lastFrames?: number;
    private lastFrameClock = 0;
    private frameMediaTime = 0;
    reset(now: number, video: HTMLVideoElement) {
        this.motionObserved = false;
        this.lastTime = video.currentTime;
        this.lastClock = now;
        this.lastFrames = videoFrames(video);
        this.lastFrameClock = now;
        this.frameMediaTime = video.currentTime;
    }
    sample(now: number, video: HTMLVideoElement, confirmed: boolean) {
        if (video.seeking || (confirmed && video.paused && !video.ended)) {
            this.reset(now, video);
            return undefined;
        }
        const time = video.currentTime;
        if (Number.isFinite(time) && Math.abs(time - this.lastTime) >= 0.1) {
            this.lastTime = time;
            this.lastClock = now;
        }
        const frames = videoFrames(video);
        if (
            frames !== undefined &&
            this.lastFrames !== undefined &&
            this.lastFrames > 0 &&
            frames > this.lastFrames &&
            confirmed
        )
            this.motionObserved = true;
        if (frames !== this.lastFrames || frames === undefined) {
            this.lastFrames = frames;
            this.lastFrameClock = now;
            this.frameMediaTime = time;
        }
        // Hardware decoders may expose a permanently zero software counter.
        // Require actual counter evidence and an advancing media clock.
        if (
            frames !== undefined &&
            frames > 0 &&
            now - this.lastFrameClock >= 12000 &&
            time - this.frameMediaTime >= 4
        )
            return 'video-frames';
        if (now - this.lastClock >= 25000) return 'media-clock';
        return undefined;
    }
}
function videoFrames(video: HTMLVideoElement): number | undefined {
    if (!video.videoWidth || !video.videoHeight) return undefined;
    let frames: number | undefined;
    try {
        const quality = video.getVideoPlaybackQuality?.();
        if (quality)
            frames = quality.totalVideoFrames - quality.droppedVideoFrames;
    } catch {
        // Hardware pipelines need not implement quality counters.
    }
    if (!frames)
        frames = (
            video as HTMLVideoElement & { webkitDecodedFrameCount?: number }
        ).webkitDecodedFrameCount;
    return typeof frames === 'number' && Number.isFinite(frames) && frames >= 0
        ? frames
        : undefined;
}

/** The timer is scoped to one native play intent and never survives cancellation. */
export class NativeLiveStallWatch extends NativeLiveStall {
    private timer?: ReturnType<typeof setInterval>;
    cancel() {
        clearInterval(this.timer);
        this.timer = undefined;
    }
    watch(
        video: HTMLVideoElement,
        enabled: boolean,
        callbacks: {
            owns: () => boolean;
            confirmed: () => boolean;
            changed: () => void;
            startupRetry?: (stillEmpty: () => boolean) => Promise<void>;
            stalled: (
                reason: NonNullable<ReturnType<NativeLiveStall['sample']>>
            ) => void;
        }
    ) {
        this.cancel();
        if (!enabled) return;
        this.reset(Date.now(), video);
        const startup = new NativeLiveStartupRetry(callbacks.startupRetry);
        this.timer = setInterval(() => {
            if (!callbacks.owns()) return;
            if (document.hidden) {
                startup.reset();
                this.reset(Date.now(), video);
                return;
            }
            if (startup.tryRetry(video, callbacks.confirmed())) return;
            const observed = this.motionObserved;
            const evidence = this.hasFrameEvidence;
            const stalled = this.sample(
                Date.now(),
                video,
                callbacks.confirmed()
            );
            if (
                observed !== this.motionObserved ||
                evidence !== this.hasFrameEvidence
            )
                callbacks.changed();
            if (!stalled) return;
            this.cancel();
            callbacks.stalled(stalled);
        }, 1000);
    }
}

/** One bounded retry when a raw native transport has never produced media. */
class NativeLiveStartupRetry {
    private started = Date.now();
    private retired = false;
    constructor(private retry?: (stillEmpty: () => boolean) => Promise<void>) {}
    reset() {
        this.started = Date.now();
    }
    tryRetry(video: HTMLVideoElement, confirmed: boolean) {
        if (!this.retry || this.retired) return false;
        if (confirmed) {
            this.retired = true;
            return false;
        }
        if (Date.now() - this.started < 10000) return false;
        const stillEmpty = () =>
            !video.seeking &&
            video.currentTime === 0 &&
            video.readyState < 2 &&
            !video.videoWidth &&
            !video.videoHeight;
        if (!stillEmpty()) return false;
        this.retired = true;
        void this.retry(stillEmpty);
        return true;
    }
}
