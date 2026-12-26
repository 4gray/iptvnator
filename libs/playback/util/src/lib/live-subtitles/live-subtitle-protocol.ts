/**
 * Wire protocol between the app and a live subtitles engine: one WebSocket
 * per playback, JSON text messages for control and binary messages for
 * audio. The engine cuts the audio into phrases, recognizes and translates
 * them, and answers with cues on the same media timeline the audio came with.
 *
 * Contract: docs/architecture/live-subtitles.md.
 */

export const LIVE_SUBTITLE_PROTOCOL_VERSION = 1;

/** Bytes in front of the PCM of an audio message: the media time, float64 LE. */
const LIVE_SUBTITLE_AUDIO_HEADER_BYTES = 8;

/**
 * Bytes in front of the PCM of a voice message: the media time of the
 * phrase's start and end (float64 LE each), the sample rate (uint32 LE) and
 * four reserved bytes.
 */
const LIVE_SUBTITLE_VOICE_HEADER_BYTES = 24;
/** A spoken line longer than this is not a line. */
const MAX_VOICE_SECONDS = 60;

/** `auto` lets the engine detect the spoken language. */
export type LiveSubtitleSourceLanguage = 'auto' | string;

/** First message of a connection, from the app. */
export interface LiveSubtitleStartMessage {
    readonly type: 'start';
    readonly protocol: number;
    readonly sampleRate: number;
    readonly sourceLanguage: LiveSubtitleSourceLanguage;
    readonly targetLanguage: string;
    /** Asks the engine to speak each translated line as well. */
    readonly voice?: true;
}

/** Sent by the engine as soon as a connection opens. */
export interface LiveSubtitleHelloMessage {
    readonly type: 'hello';
    readonly protocol: number;
    /** Free text for the settings page, e.g. the model names. */
    readonly engine: string;
    /** Whether this engine can speak translated lines at all. */
    readonly voice: boolean;
}

/** The engine's answer to `start`: it now takes audio. */
interface LiveSubtitleReadyMessage {
    readonly type: 'ready';
    readonly engine: string;
    /** Whether the lines of this session will be spoken. */
    readonly voice: boolean;
}

/** A translated line as speech, for the phrase between `start` and `end`. */
export interface LiveSubtitleVoiceClip {
    readonly start: number;
    readonly end: number;
    readonly sampleRate: number;
    /** 16-bit mono PCM. */
    readonly pcm: Int16Array;
}

export interface LiveSubtitleCueMessage {
    readonly type: 'cue';
    /** Media time of the first and last word, in seconds. */
    readonly start: number;
    readonly end: number;
    readonly text: string;
    /** What was heard, in the spoken language. */
    readonly sourceText?: string;
    readonly language?: string;
}

interface LiveSubtitleErrorMessage {
    readonly type: 'error';
    readonly code: string;
    readonly message?: string;
}

export type LiveSubtitleServerMessage =
    | LiveSubtitleHelloMessage
    | LiveSubtitleReadyMessage
    | LiveSubtitleCueMessage
    | LiveSubtitleErrorMessage;

export function createLiveSubtitleStartMessage(
    sampleRate: number,
    sourceLanguage: LiveSubtitleSourceLanguage,
    targetLanguage: string,
    voice = false
): LiveSubtitleStartMessage {
    return {
        type: 'start',
        protocol: LIVE_SUBTITLE_PROTOCOL_VERSION,
        sampleRate,
        sourceLanguage,
        targetLanguage,
        ...(voice ? { voice: true as const } : {}),
    };
}

/** Reads a binary engine message: one spoken line, or `null`. */
export function decodeLiveSubtitleVoice(
    raw: unknown
): LiveSubtitleVoiceClip | null {
    if (
        !(raw instanceof ArrayBuffer) ||
        raw.byteLength <= LIVE_SUBTITLE_VOICE_HEADER_BYTES
    ) {
        return null;
    }
    const view = new DataView(raw);
    const start = view.getFloat64(0, true);
    const end = view.getFloat64(8, true);
    const sampleRate = view.getUint32(16, true);
    const samples = (raw.byteLength - LIVE_SUBTITLE_VOICE_HEADER_BYTES) >> 1;
    if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end < start ||
        sampleRate < 8000 ||
        sampleRate > 96000 ||
        samples > sampleRate * MAX_VOICE_SECONDS
    ) {
        return null;
    }
    const pcm = new Int16Array(samples);
    for (let index = 0; index < samples; index += 1) {
        pcm[index] = view.getInt16(
            LIVE_SUBTITLE_VOICE_HEADER_BYTES + index * 2,
            true
        );
    }
    return { start, end, sampleRate, pcm };
}

/** One audio message: the media time of the first sample, then 16-bit PCM. */
export function encodeLiveSubtitleAudio(
    mediaTime: number,
    pcm: Int16Array
): ArrayBuffer {
    const buffer = new ArrayBuffer(
        LIVE_SUBTITLE_AUDIO_HEADER_BYTES + pcm.length * 2
    );
    const view = new DataView(buffer);
    view.setFloat64(0, mediaTime, true);
    for (let index = 0; index < pcm.length; index += 1) {
        view.setInt16(
            LIVE_SUBTITLE_AUDIO_HEADER_BYTES + index * 2,
            pcm[index],
            true
        );
    }
    return buffer;
}

const MAX_CUE_TEXT_LENGTH = 2000;

/** Parses an engine message; anything malformed or unknown is `null`. */
export function parseLiveSubtitleServerMessage(
    raw: unknown
): LiveSubtitleServerMessage | null {
    if (typeof raw !== 'string') {
        return null;
    }
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const message = value as Record<string, unknown>;
    if (message['type'] === 'hello') {
        return {
            type: 'hello',
            protocol:
                typeof message['protocol'] === 'number'
                    ? message['protocol']
                    : 0,
            engine: readText(message['engine'], 200) ?? '',
            voice: message['voice'] === true,
        };
    }
    if (message['type'] === 'ready') {
        return {
            type: 'ready',
            engine: readText(message['engine'], 200) ?? '',
            voice: message['voice'] === true,
        };
    }
    if (message['type'] === 'error') {
        return {
            type: 'error',
            code: readText(message['code'], 64) ?? 'unknown',
            message: readText(message['message'], 500),
        };
    }
    if (message['type'] === 'cue') {
        const start = message['start'];
        const end = message['end'];
        const text = readText(message['text'], MAX_CUE_TEXT_LENGTH)?.trim();
        if (
            typeof start !== 'number' ||
            typeof end !== 'number' ||
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            end < start ||
            !text
        ) {
            return null;
        }
        return {
            type: 'cue',
            start,
            end,
            text,
            sourceText: readText(message['sourceText'], MAX_CUE_TEXT_LENGTH),
            language: readText(message['language'], 16),
        };
    }
    return null;
}

function readText(value: unknown, maxLength: number): string | undefined {
    return typeof value === 'string' ? value.slice(0, maxLength) : undefined;
}

/**
 * Engine address as the user typed it → a WebSocket URL, or `null` when it
 * is not one. A bare `host:port` means `ws://`.
 */
export function normalizeLiveSubtitleEngineUrl(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
        ? trimmed.replace(/^http(s?):\/\//i, 'ws$1://')
        : `ws://${trimmed}`;
    try {
        const url = new URL(candidate);
        if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
            return null;
        }
        if (!url.hostname || url.username || url.password) {
            return null;
        }
        url.hash = '';
        return url.toString().replace(/\/$/, '');
    } catch {
        return null;
    }
}

/**
 * Asks the engine at `url` who it is. Resolves with its `hello`, or `null`
 * when nothing answers in time or what answers is not an engine.
 */
export function probeLiveSubtitleEngine(
    url: string,
    timeoutMs = 2500,
    Socket: typeof WebSocket | undefined = globalThis.WebSocket
): Promise<LiveSubtitleHelloMessage | null> {
    return new Promise((resolve) => {
        if (typeof Socket !== 'function') {
            resolve(null);
            return;
        }
        let socket: WebSocket;
        try {
            socket = new Socket(url);
        } catch {
            resolve(null);
            return;
        }
        let settled = false;
        const finish = (hello: LiveSubtitleHelloMessage | null) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            try {
                socket.close();
            } catch {
                // Nothing to close.
            }
            resolve(hello);
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        socket.addEventListener('message', (event) => {
            const message = parseLiveSubtitleServerMessage(event.data);
            finish(message?.type === 'hello' ? message : null);
        });
        socket.addEventListener('error', () => finish(null));
        socket.addEventListener('close', () => finish(null));
    });
}
