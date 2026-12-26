import {
    Fmp4AudioDemuxer,
    type Fmp4AudioTrack,
    fmp4AudioDecoderConfig,
} from '@iptvnator/playback/util';
import {
    type LiveSubtitleAudioFrame,
    LiveSubtitlePcmStage,
} from './live-subtitle-pcm-stage';
import type { MediaSourceTapChunk } from './media-source-tap';

export type { LiveSubtitleAudioFrame } from './live-subtitle-pcm-stage';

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

/**
 * Turns the fragmented MP4 a player appends into 16 kHz mono PCM: finds the
 * audio track, decodes it with WebCodecs in one continuous decoder (so
 * segment borders leave no seams) and resamples. Times are the media
 * element's own timeline, so cues made from this audio line up with the
 * picture without any further mapping.
 */
export class LiveSubtitleAudioPipeline {
    private readonly demuxers = new Map<number, Fmp4AudioDemuxer>();
    private readonly stage: LiveSubtitlePcmStage;
    private activeBufferId: number | null = null;
    private decoder: AudioDecoder | null = null;
    private decoderGeneration = 0;
    private closed = false;

    constructor(private readonly config: LiveSubtitleAudioPipelineConfig) {
        this.stage = new LiveSubtitlePcmStage(config.onAudio);
    }

    /** Media time up to which audio has been handed on, or `null` before any. */
    get audioEndTime(): number | null {
        return this.stage.endTime;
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
        this.stage.flush();
    }

    close(): void {
        this.closed = true;
        this.closeDecoder();
        this.demuxers.clear();
        this.stage.discard();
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
                    this.stage.accept(data, data.timestamp / 1e6);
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

    private fail(issue: LiveSubtitleAudioIssue): void {
        this.closeDecoder();
        this.config.onIssue(issue);
    }

    private closeDecoder(): void {
        this.decoderGeneration += 1;
        const decoder = this.decoder;
        this.decoder = null;
        this.stage.restart();
        if (decoder && decoder.state !== 'closed') {
            try {
                decoder.close();
            } catch {
                // Already closed by its own error.
            }
        }
    }
}
