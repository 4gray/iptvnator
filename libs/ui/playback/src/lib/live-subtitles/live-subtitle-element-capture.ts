import {
    type LiveSubtitleAudioBlock,
    type LiveSubtitleAudioFrame,
    LiveSubtitlePcmStage,
} from './live-subtitle-pcm-stage';

/** A running capture of a media element's own sound. */
export interface LiveSubtitleCapture {
    /** Media time up to which sound was heard, or `null` before any. */
    readonly endTime: number | null;
    /** Sends on what is batched; called when the sound pauses. */
    flush(): void;
    /** The playhead jumped: the next sound starts a new run. */
    reanchor(): void;
    stop(): void;
}

/**
 * Why a capture did not start: the media was loaded without permission to
 * read it (`cross-origin`), or this runtime or this media cannot be captured.
 */
export type LiveSubtitleCaptureRefusal = 'cross-origin' | 'unsupported';

export type LiveSubtitleCaptureStarter = (
    video: HTMLVideoElement,
    onAudio: (frame: LiveSubtitleAudioFrame) => void
) => LiveSubtitleCapture | LiveSubtitleCaptureRefusal;

/** The audio block a track processor yields: WebCodecs `AudioData`. */
type CapturedBlock = LiveSubtitleAudioBlock & { close(): void };

interface CapturedTrack {
    readonly kind: string;
    stop(): void;
}

/** What the capture needs from the browser; injectable for specs. */
export interface LiveSubtitleCaptureEnvironment {
    /** `HTMLMediaElement.captureStream()`; throws on cross-origin media. */
    captureStream(video: HTMLVideoElement): {
        getAudioTracks(): CapturedTrack[];
    };
    /** Reads decoded audio from a captured track. */
    readTrack(track: CapturedTrack): ReadableStream<CapturedBlock>;
    now(): number;
}

/** A silence this long between two blocks is a pause or a stall. */
const PAUSE_GAP_MS = 400;
/** At normal speed the sound may drift this far from the playhead. */
const MAX_DRIFT_SECONDS = 1;

function browserEnvironment(): LiveSubtitleCaptureEnvironment | null {
    const scope = globalThis as unknown as {
        MediaStreamTrackProcessor?: new (init: { track: unknown }) => {
            readable: ReadableStream<CapturedBlock>;
        };
    };
    const Processor = scope.MediaStreamTrackProcessor;
    if (typeof Processor !== 'function') {
        return null;
    }
    return {
        captureStream: (video) =>
            (
                video as unknown as {
                    captureStream(): { getAudioTracks(): CapturedTrack[] };
                }
            ).captureStream(),
        readTrack: (track) => new Processor({ track }).readable,
        now: () => Date.now(),
    };
}

/**
 * Listens to what a media element is playing right now, for playback that
 * keeps no Media Source buffers (a plain MP4 or MKV file). Unlike the tap it
 * cannot hear ahead of the picture: every phrase is known only after it was
 * spoken, so its subtitle follows a few seconds late.
 *
 * The sound is whatever the element decodes, at full level whatever the
 * volume, and stops while the element is paused. Times are the element's
 * `currentTime` at the start of a run and count on from there.
 */
export const startLiveSubtitleCapture: LiveSubtitleCaptureStarter = (
    video,
    onAudio
) => startCaptureWith(browserEnvironment(), video, onAudio);

export function startCaptureWith(
    environment: LiveSubtitleCaptureEnvironment | null,
    video: HTMLVideoElement,
    onAudio: (frame: LiveSubtitleAudioFrame) => void
): LiveSubtitleCapture | LiveSubtitleCaptureRefusal {
    if (
        !environment ||
        typeof (video as { captureStream?: unknown }).captureStream !==
            'function'
    ) {
        return 'unsupported';
    }
    let track: CapturedTrack | undefined;
    try {
        track = environment.captureStream(video).getAudioTracks()[0];
    } catch (error) {
        return (error as { name?: string } | null)?.name === 'SecurityError'
            ? 'cross-origin'
            : 'unsupported';
    }
    if (!track) {
        return 'unsupported';
    }
    return new ElementCapture(environment, video, track, onAudio);
}

class ElementCapture implements LiveSubtitleCapture {
    private readonly stage: LiveSubtitlePcmStage;
    private readonly reader: ReadableStreamDefaultReader<CapturedBlock>;
    private lastBlockAt = 0;
    private stopped = false;

    constructor(
        private readonly environment: LiveSubtitleCaptureEnvironment,
        private readonly video: HTMLVideoElement,
        private readonly track: CapturedTrack,
        onAudio: (frame: LiveSubtitleAudioFrame) => void
    ) {
        this.stage = new LiveSubtitlePcmStage(onAudio);
        this.reader = environment.readTrack(track).getReader();
        void this.read();
    }

    get endTime(): number | null {
        return this.stage.endTime;
    }

    flush(): void {
        this.stage.flush();
    }

    reanchor(): void {
        this.stage.flush();
        this.stage.restart();
    }

    stop(): void {
        if (this.stopped) {
            return;
        }
        this.stopped = true;
        this.stage.discard();
        void this.reader.cancel().catch(() => undefined);
        this.track.stop();
    }

    private async read(): Promise<void> {
        try {
            while (!this.stopped) {
                const { value, done } = await this.reader.read();
                if (done || !value) {
                    return;
                }
                if (!this.stopped) {
                    this.accept(value);
                }
                value.close();
            }
        } catch {
            // The track ended with its media; the session is told by silence.
        }
    }

    private accept(block: CapturedBlock): void {
        const now = this.environment.now();
        const seconds = block.numberOfFrames / block.sampleRate;
        // The block was just played, so it ends about at the playhead.
        const heardAt = Math.max(0, this.video.currentTime - seconds);
        const expected = this.stage.endTime;
        const paused = now - this.lastBlockAt > PAUSE_GAP_MS;
        const drifted =
            expected !== null &&
            this.video.playbackRate === 1 &&
            Math.abs(heardAt - expected) > MAX_DRIFT_SECONDS;
        this.lastBlockAt = now;
        if (expected === null || paused || drifted) {
            this.reanchor();
            this.stage.accept(block, heardAt);
            return;
        }
        this.stage.accept(block, expected);
    }
}
