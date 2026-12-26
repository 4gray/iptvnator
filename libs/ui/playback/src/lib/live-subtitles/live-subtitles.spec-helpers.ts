import {
    FMP4_AUDIO_TIMESCALE,
    FMP4_AUDIO_TRACK_ID,
    fmp4Fragment,
    fmp4InitSegment,
} from '@iptvnator/shared/testing';
import type { LiveSubtitleAudioPipelineConfig } from './live-subtitle-audio-pipeline';
import type { MediaSourceTapChunk } from './media-source-tap';

/** A WebSocket that records what is sent and lets a spec play the engine. */
export class FakeEngineSocket {
    static instances: FakeEngineSocket[] = [];
    static get last(): FakeEngineSocket {
        return FakeEngineSocket.instances[
            FakeEngineSocket.instances.length - 1
        ];
    }
    readyState = 0;
    binaryType = '';
    closed = false;
    readonly sent: (string | ArrayBuffer)[] = [];
    private readonly handlers = new Map<string, ((event: unknown) => void)[]>();

    constructor(readonly url: string) {
        FakeEngineSocket.instances.push(this);
    }

    addEventListener(type: string, handler: (event: unknown) => void): void {
        this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    }

    send(message: string | ArrayBuffer): void {
        this.sent.push(message);
    }

    close(): void {
        this.closed = true;
        this.readyState = 3;
    }

    emit(type: string, event: unknown = {}): void {
        for (const handler of this.handlers.get(type) ?? []) {
            handler(event);
        }
    }

    /** The engine accepts the connection and answers `start`. */
    open(): void {
        this.readyState = 1;
        this.emit('open');
        this.message({ type: 'ready', engine: 'Stand-in engine' });
    }

    message(value: unknown): void {
        this.emit('message', { data: JSON.stringify(value) });
    }

    /** Media times of the audio messages sent so far. */
    audioTimes(): number[] {
        return this.sent
            .filter(
                (message): message is ArrayBuffer => typeof message !== 'string'
            )
            .map((message) => new DataView(message).getFloat64(0, true));
    }

    static asWebSocket(): typeof WebSocket {
        return FakeEngineSocket as unknown as typeof WebSocket;
    }
}

interface FakeDecoderInit {
    output: (data: AudioData) => void;
    error: (error: DOMException) => void;
}

/**
 * WebCodecs stand-ins: every "encoded" frame decodes at once into 1024
 * samples of a constant at 44.1 kHz, the frame size of AAC.
 */
export function fakeAudioCodecs(options: { rejectConfig?: boolean } = {}) {
    const decoders: FakeAudioDecoder[] = [];
    class FakeAudioDecoder {
        state = 'unconfigured';
        configured: unknown = null;
        constructor(readonly init: FakeDecoderInit) {
            decoders.push(this);
        }
        configure(config: unknown): void {
            if (options.rejectConfig) {
                throw new Error('unsupported');
            }
            this.configured = config;
            this.state = 'configured';
        }
        decode(chunk: { timestamp: number }): void {
            const frames = 1024;
            this.init.output({
                timestamp: chunk.timestamp,
                numberOfFrames: frames,
                numberOfChannels: 2,
                sampleRate: FMP4_AUDIO_TIMESCALE,
                copyTo: (target: Float32Array) => target.fill(0.25),
                close: () => undefined,
            } as unknown as AudioData);
        }
        close(): void {
            this.state = 'closed';
        }
    }
    class FakeEncodedAudioChunk {
        readonly timestamp: number;
        constructor(init: { timestamp: number }) {
            this.timestamp = init.timestamp;
        }
    }
    return {
        decoders,
        codecs: {
            AudioDecoder: FakeAudioDecoder,
            EncodedAudioChunk: FakeEncodedAudioChunk,
        } as unknown as NonNullable<LiveSubtitleAudioPipelineConfig['codecs']>,
    };
}

export const AUDIO_BUFFER_ID = 7;
const AUDIO_MIME = 'audio/mp4;codecs="mp4a.40.2"';

/** The init segment of an audio buffer, as the tap hands it over. */
export function initChunk(bufferId = AUDIO_BUFFER_ID): MediaSourceTapChunk {
    return {
        bufferId,
        mimeType: AUDIO_MIME,
        bytes: fmp4InitSegment(),
        timestampOffset: 0,
    };
}

/** `seconds` of audio starting at `time`, as one appended fragment. */
export function audioChunk(
    time: number,
    seconds: number,
    timestampOffset = 0,
    bufferId = AUDIO_BUFFER_ID
): MediaSourceTapChunk {
    const frames = Math.round((seconds * FMP4_AUDIO_TIMESCALE) / 1024);
    return {
        bufferId,
        mimeType: AUDIO_MIME,
        bytes: fmp4Fragment(
            FMP4_AUDIO_TRACK_ID,
            Math.round(time * FMP4_AUDIO_TIMESCALE),
            Array.from({ length: frames }, () => ({
                bytes: [1, 2, 3],
                duration: 1024,
            }))
        ),
        timestampOffset,
    };
}

/** As much of a `<video>` as live subtitles touch. */
export class FakeVideo extends EventTarget {
    currentTime = 0;
    paused = false;
    readyState = 4;
    duration = Infinity;
    currentSrc = '';
    src = '';
    srcObject: unknown = null;
    volume = 1;
    muted = false;
    pauses = 0;
    plays = 0;

    pause(): void {
        this.paused = true;
        this.pauses += 1;
        this.dispatchEvent(new Event('pause'));
    }

    play(): Promise<void> {
        this.paused = false;
        this.plays += 1;
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
    }

    asVideo(): HTMLVideoElement {
        return this as unknown as HTMLVideoElement;
    }
}

/** A sound started in a `FakeAudioContext`. */
export interface FakeVoiceSource {
    /** Length of what was handed over, in seconds. */
    readonly seconds: number;
    /** Where in it playback began. */
    offset: number;
    stopped: boolean;
    onended: (() => void) | null;
    /** The sound ran to its end. */
    finish(): void;
}

/** As much of Web Audio as the voice-over touches; nothing is heard. */
export class FakeAudioContext {
    currentTime = 0;
    state = 'running';
    destination = {};
    readonly sources: FakeVoiceSource[] = [];
    readonly gain = { value: 1 };

    resume(): Promise<void> {
        this.state = 'running';
        return Promise.resolve();
    }

    createBuffer(_channels: number, length: number, sampleRate: number) {
        const samples = new Float32Array(length);
        return {
            seconds: length / sampleRate,
            getChannelData: () => samples,
        };
    }

    createGain() {
        return {
            gain: this.gain,
            connect: () => undefined,
            disconnect: () => undefined,
        };
    }

    createBufferSource() {
        const sources = this.sources;
        const source = {
            buffer: null as { seconds: number } | null,
            offset: 0,
            stopped: false,
            onended: null as (() => void) | null,
            get seconds() {
                return this.buffer?.seconds ?? 0;
            },
            connect: () => undefined,
            disconnect: () => undefined,
            start(_when: number, offset: number) {
                this.offset = offset;
                sources.push(this);
            },
            stop() {
                this.stopped = true;
            },
            finish() {
                this.onended?.();
            },
        };
        return source;
    }

    asContext(): AudioContext {
        return this as unknown as AudioContext;
    }
}
