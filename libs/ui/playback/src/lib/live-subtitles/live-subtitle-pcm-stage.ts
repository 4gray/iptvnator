import {
    LIVE_SUBTITLE_SAMPLE_RATE,
    PcmResampler,
    floatToPcm16,
} from '@iptvnator/playback/util';

/** Mono 16 kHz PCM with the media time of its first sample. */
export interface LiveSubtitleAudioFrame {
    readonly mediaTime: number;
    readonly pcm: Int16Array;
}

/** The part of WebCodecs `AudioData` the stage reads. */
export type LiveSubtitleAudioBlock = Pick<
    AudioData,
    'numberOfFrames' | 'numberOfChannels' | 'sampleRate' | 'copyTo'
>;

/** Frames are sent on in pieces of at least this many samples (0.25 s). */
const MIN_FRAME_SAMPLES = LIVE_SUBTITLE_SAMPLE_RATE / 4;
/** A larger step between two decoded blocks is a break in the audio. */
const GAP_TOLERANCE_SECONDS = 0.06;

/**
 * Turns decoded audio blocks into 16 kHz mono PCM frames on the media
 * timeline: mixes the channels down, resamples without seams between blocks
 * and batches the result. A block that does not follow the one before it
 * starts a new run.
 */
export class LiveSubtitlePcmStage {
    private readonly resampler = new PcmResampler();
    /** Media time expected for the next block. */
    private nextInputTime: number | null = null;
    /** Media time of the next resampled sample. */
    private outputTime = 0;
    private pending: Int16Array[] = [];
    private pendingSamples = 0;
    private pendingTime = 0;

    constructor(
        private readonly onAudio: (frame: LiveSubtitleAudioFrame) => void
    ) {}

    /** Media time up to which audio was taken in, or `null` before any. */
    get endTime(): number | null {
        return this.nextInputTime;
    }

    /** `time` is the media time of the block's first sample, in seconds. */
    accept(data: LiveSubtitleAudioBlock, time: number): void {
        const frames = data.numberOfFrames;
        const rate = data.sampleRate;
        if (
            this.nextInputTime === null ||
            Math.abs(time - this.nextInputTime) > GAP_TOLERANCE_SECONDS
        ) {
            this.flush();
            this.resampler.reset();
            this.outputTime = time;
        }
        this.nextInputTime = time + frames / rate;

        const mono = new Float32Array(frames);
        const channels = data.numberOfChannels;
        const plane = channels > 1 ? new Float32Array(frames) : mono;
        for (let channel = 0; channel < channels; channel += 1) {
            data.copyTo(plane, { planeIndex: channel, format: 'f32-planar' });
            if (channels > 1) {
                for (let index = 0; index < frames; index += 1) {
                    mono[index] += plane[index] / channels;
                }
            }
        }

        const resampled = this.resampler.process(mono, rate);
        if (resampled.length === 0) {
            return;
        }
        if (this.pendingSamples === 0) {
            this.pendingTime = this.outputTime;
        }
        this.pending.push(floatToPcm16(resampled));
        this.pendingSamples += resampled.length;
        this.outputTime += resampled.length / LIVE_SUBTITLE_SAMPLE_RATE;
        if (this.pendingSamples >= MIN_FRAME_SAMPLES) {
            this.flush();
        }
    }

    /** Sends on whatever is batched; called when the audio pauses. */
    flush(): void {
        if (this.pendingSamples === 0) {
            return;
        }
        const pcm = new Int16Array(this.pendingSamples);
        let offset = 0;
        for (const part of this.pending) {
            pcm.set(part, offset);
            offset += part.length;
        }
        const mediaTime = this.pendingTime;
        this.pending = [];
        this.pendingSamples = 0;
        this.onAudio({ mediaTime, pcm });
    }

    /** Forgets where the audio was, so the next block starts a new run. */
    restart(): void {
        this.nextInputTime = null;
    }

    /** Drops what is batched and not sent yet. */
    discard(): void {
        this.pending = [];
        this.pendingSamples = 0;
    }
}
