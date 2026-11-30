import {
    AudioDecodeVerdict,
    evaluateAudioDecode,
    type MediaDecodeCounters,
} from '@iptvnator/playback/util';

export const AUDIO_DECODE_SAMPLE_MS = 1000;

/**
 * The largest media-time step between two samples that still counts as
 * playback. Larger steps are seeks (or a resume jump) and add nothing.
 */
const MAX_PLAYED_STEP_SECONDS = (AUDIO_DECODE_SAMPLE_MS / 1000) * 2.5;

interface SourceSample {
    readonly src: string;
    playedSeconds: number;
    lastTime: number;
    settled: boolean;
}

/** Chromium's decode counters, or `null` where the browser has none. */
export function readMediaDecodeCounters(
    video: HTMLMediaElement
): MediaDecodeCounters | null {
    const element = video as HTMLMediaElement & {
        readonly webkitAudioDecodedByteCount?: unknown;
        readonly webkitVideoDecodedByteCount?: unknown;
    };
    const audioBytes = element.webkitAudioDecodedByteCount;
    const videoBytes = element.webkitVideoDecodedByteCount;
    return typeof audioBytes === 'number' && typeof videoBytes === 'number'
        ? { audioBytes, videoBytes }
        : null;
}

/**
 * Samples the media element inside one web engine's host and reports, once
 * per source, that video decodes while no audio does. A source is identified
 * by `currentSrc`, so a channel change on the same element starts over. It
 * stops for good in a browser without decode counters.
 */
export class AudioDecodeWatch {
    private sample: SourceSample | null = null;
    private timer: ReturnType<typeof setInterval> | null;

    constructor(
        private readonly host: HTMLElement,
        private readonly onNoAudio: () => void
    ) {
        this.timer = setInterval(() => this.tick(), AUDIO_DECODE_SAMPLE_MS);
    }

    stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    private tick(): void {
        const video = this.host.querySelector('video');
        if (!video?.currentSrc) {
            return;
        }
        const counters = readMediaDecodeCounters(video);
        if (counters === null) {
            this.stop();
            return;
        }
        const sample = this.sampleFor(video);
        if (sample.settled) {
            return;
        }
        const step = video.currentTime - sample.lastTime;
        sample.lastTime = video.currentTime;
        if (
            !video.paused &&
            !video.seeking &&
            step > 0 &&
            step <= MAX_PLAYED_STEP_SECONDS
        ) {
            sample.playedSeconds += step;
        }
        const verdict = evaluateAudioDecode(sample.playedSeconds, counters);
        if (verdict === AudioDecodeVerdict.Pending) {
            return;
        }
        sample.settled = true;
        if (verdict === AudioDecodeVerdict.NoAudioDecoded) {
            this.onNoAudio();
        }
    }

    private sampleFor(video: HTMLVideoElement): SourceSample {
        if (this.sample?.src !== video.currentSrc) {
            this.sample = {
                src: video.currentSrc,
                playedSeconds: 0,
                lastTime: video.currentTime,
                settled: false,
            };
        }
        return this.sample;
    }
}
