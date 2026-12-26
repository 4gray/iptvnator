import {
    type LiveSubtitleCueMessage,
    type LiveSubtitleStartMessage,
    type LiveSubtitleVoiceClip,
    decodeLiveSubtitleVoice,
    encodeLiveSubtitleAudio,
    parseLiveSubtitleServerMessage,
} from '@iptvnator/playback/util';
import type { LiveSubtitleAudioFrame } from './live-subtitle-audio-pipeline';

export interface LiveSubtitleEngineClientConfig {
    readonly url: string;
    readonly start: LiveSubtitleStartMessage;
    /** `voice`: whether the engine will speak the lines of this session. */
    onReady: (engine: string, voice: boolean) => void;
    onCue: (cue: LiveSubtitleCueMessage) => void;
    /** A line as speech; it follows the cue of the same phrase. */
    onVoice?: (clip: LiveSubtitleVoiceClip) => void;
    /** The engine reported an error; the connection is closed after it. */
    onEngineError: (code: string) => void;
    /** The connection ended or never opened. */
    onDisconnected: () => void;
    webSocket?: typeof WebSocket;
}

/** Audio queued while the socket opens: at most this many seconds of it. */
const MAX_QUEUED_SECONDS = 120;

/**
 * One WebSocket to the live subtitles engine. Audio sent before the socket
 * is open is queued. It never reconnects by itself: the session decides.
 */
export class LiveSubtitleEngineClient {
    private readonly socket: WebSocket | null;
    private queue: ArrayBuffer[] = [];
    private queuedSeconds = 0;
    private closed = false;

    constructor(private readonly config: LiveSubtitleEngineClientConfig) {
        const Socket = config.webSocket ?? globalThis.WebSocket;
        let socket: WebSocket | null = null;
        try {
            socket = new Socket(config.url);
            socket.binaryType = 'arraybuffer';
        } catch {
            socket = null;
        }
        this.socket = socket;
        if (!socket) {
            queueMicrotask(() => this.disconnected());
            return;
        }
        socket.addEventListener('open', () => {
            socket.send(JSON.stringify(config.start));
            for (const message of this.queue) {
                socket.send(message);
            }
            this.queue = [];
            this.queuedSeconds = 0;
        });
        socket.addEventListener('message', (event) =>
            this.handleMessage(event.data)
        );
        socket.addEventListener('close', () => this.disconnected());
        socket.addEventListener('error', () => this.disconnected());
    }

    sendAudio(frame: LiveSubtitleAudioFrame): void {
        const socket = this.socket;
        if (this.closed || !socket) {
            return;
        }
        const message = encodeLiveSubtitleAudio(frame.mediaTime, frame.pcm);
        if (socket.readyState === 1) {
            socket.send(message);
            return;
        }
        if (socket.readyState === 0) {
            this.queue.push(message);
            this.queuedSeconds +=
                frame.pcm.length / this.config.start.sampleRate;
            while (
                this.queuedSeconds > MAX_QUEUED_SECONDS &&
                this.queue.length > 1
            ) {
                const dropped = this.queue.shift();
                this.queuedSeconds -=
                    ((dropped?.byteLength ?? 0) - 8) /
                    2 /
                    this.config.start.sampleRate;
            }
        }
    }

    close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        this.queue = [];
        try {
            this.socket?.close();
        } catch {
            // Closing a socket that never opened can throw in old engines.
        }
    }

    private handleMessage(data: unknown): void {
        if (this.closed) {
            return;
        }
        if (typeof data !== 'string') {
            const clip = decodeLiveSubtitleVoice(data);
            if (clip) {
                this.config.onVoice?.(clip);
            }
            return;
        }
        const message = parseLiveSubtitleServerMessage(data);
        if (!message) {
            return;
        }
        if (message.type === 'ready') {
            this.config.onReady(message.engine, message.voice);
        } else if (message.type === 'cue') {
            this.config.onCue(message);
        } else if (message.type === 'error') {
            this.config.onEngineError(message.code);
        }
    }

    private disconnected(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        this.queue = [];
        this.config.onDisconnected();
    }
}
