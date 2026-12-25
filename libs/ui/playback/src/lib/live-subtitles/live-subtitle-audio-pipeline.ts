import {
    Fmp4AudioDemuxer,
    type Fmp4AudioTrack,
    LIVE_SUBTITLE_SAMPLE_RATE,
    PcmResampler,
    floatToPcm16,
    fmp4AudioDecoderConfig,
} from '@iptvnator/playback/util';
import type { MediaSourceTapChunk } from './media-source-tap';

/** Mono 16 kHz PCM with the media time of its first sample. */
export interface LiveSubtitleAudioFrame {
    readonly mediaTime: number;
    readonly pcm: Int16Array;
}

/** Why no audio comes out: a format the tap cannot read, or a decoder fault. */
export type LiveSubtitleAudioIssue = 'unsupported-audio' | 'decode-error';

export interface LiveSubtitleAudioPipelineConfig {
    onAudio: (frame: LiveSubtitleAudioFrame) => void;
    onIssue: (issue: LiveSubtitleAudioIssue) => void;
    /** WebCodecs constructors; injectable for specs. */
    codecs?: {
        AudioDecoder: typeof AudioDecoder;
        EncodedAudioChunk: typeof EncodedAudioChunk;
    };
}

/** Frames are sent on in pieces of at least this many samples (0.25 s). */
const MIN_FRAME_SAMPLES = LIVE_SUBTITLE_SAMPLE_RATE / 4;
/** A larger step between two decoded blocks is a break in the audio. */
const GAP_TOLERANCE_SECONDS = 0.06;

/**
 * Turns the fragmented MP4 a player appends into 16 kHz mono PCM: finds the
 * audio track, decodes it with WebCodecs in one continuous decoder (so
 * segment borders leave no seams) and resamples. Times are the media
 * element's own timeline, so cues made from this audio line up with the
 * picture without any further mapping.
 */
export class LiveSubtitleAudioPipeline {
    private readonly demuxers = new Map<number, Fmp4AudioDemuxer>();
    private readonly resampler = new PcmResampler();
    private activeBufferId: number | null = null;
    private decoder: AudioDecoder | null = null;
    private decoderGeneration = 0;
    /** Media time expected for the next decoded block. */
    private nextInputTime: number | null = null;
    /** Media time of the next resampled sample. */
    private outputTime = 0;
    private pending: Int16Array[] = [];
    private pendingSamples = 0;
    private pendingTime = 0;
    private closed = false;

    constructor(private readonly config: LiveSubtitleAudioPipelineConfig) {}

    /** Media time up to which audio has been handed on, or `null` before any. */
    get audioEndTime(): number | null {
        return this.nextInputTime;
    }

    push(chunk: MediaSourceTapChunk): void {
        if (this.closed) {
            return;
        }
        let demuxer = this.demuxers.get(chunk.bufferId);
        if (!demuxer) {
            demuxer = new Fmp4AudioDemuxer();
            this.demuxers.set(chunk.bufferId, demuxer);
        }
        const result = demuxer.push(chunk.bytes);
        if (result.track) {
            this.useTrack(chunk.bufferId, result.track);
        }
        if (chunk.bufferId !== this.activeBufferId || !this.decoder) {
            return;
        }
        const codecs = this.codecs();
        for (const sample of result.samples) {
            try {
                this.decoder.decode(
                    new codecs.EncodedAudioChunk({
                        type: 'key',
                        timestamp: Math.round(
                            (sample.time + chunk.timestampOffset) * 1e6
                        ),
                        duration: Math.round(sample.duration * 1e6),
                        data: sample.data,
                    })
                );
            } catch {
                this.fail('decode-error');
                return;
            }
        }
    }

    /** Sends on whatever is batched; called when the appends pause. */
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
        this.config.onAudio({ mediaTime, pcm });
    }

    close(): void {
        this.closed = true;
        this.closeDecoder();
        this.demuxers.clear();
        this.pending = [];
        this.pendingSamples = 0;
    }

    private codecs() {
        return (
            this.config.codecs ?? {
                AudioDecoder: globalThis.AudioDecoder,
                EncodedAudioChunk: globalThis.EncodedAudioChunk,
            }
        );
    }

    private useTrack(bufferId: number, track: Fmp4AudioTrack): void {
        if (this.activeBufferId !== null && this.activeBufferId !== bufferId) {
            // One audio buffer per playback; a second one is an alternate.
            return;
        }
        this.activeBufferId = bufferId;
        this.closeDecoder();
        const decoderConfig = fmp4AudioDecoderConfig(track);
        const { AudioDecoder } = this.codecs();
        if (!decoderConfig || typeof AudioDecoder !== 'function') {
            this.config.onIssue('unsupported-audio');
            return;
        }
        const generation = ++this.decoderGeneration;
        const decoder = new AudioDecoder({
            output: (data) => {
                if (generation === this.decoderGeneration && !this.closed) {
                    this.handleDecoded(data);
                }
                data.close();
            },
            error: (error) => {
                if (generation === this.decoderGeneration) {
                    this.fail(
                        error?.name === 'NotSupportedError'
                            ? 'unsupported-audio'
                            : 'decode-error'
                    );
                }
            },
        });
        try {
            decoder.configure({
                ...decoderConfig,
                sampleRate: track.sampleRate || 48000,
                numberOfChannels: track.channels || 2,
            });
        } catch {
            this.config.onIssue('unsupported-audio');
            return;
        }
        this.decoder = decoder;
    }

    private handleDecoded(data: AudioData): void {
        const time = data.timestamp / 1e6;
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

    private fail(issue: LiveSubtitleAudioIssue): void {
        this.closeDecoder();
        this.config.onIssue(issue);
    }

    private closeDecoder(): void {
        this.decoderGeneration += 1;
        const decoder = this.decoder;
        this.decoder = null;
        this.nextInputTime = null;
        if (decoder && decoder.state !== 'closed') {
            try {
                decoder.close();
            } catch {
                // Already closed by its own error.
            }
        }
    }
}
