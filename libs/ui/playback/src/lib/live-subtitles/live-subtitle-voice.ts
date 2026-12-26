import {
    type LiveSubtitleVoiceClip,
    LiveSubtitleVoiceQueue,
} from '@iptvnator/playback/util';
import {
    duckVideo,
    readVideoVolume,
} from '../player-controls/web-video-controls.media-helpers';

/** What the voice-over needs of the player whose programme it speaks over. */
export interface LiveSubtitleVoiceOutput {
    /** The volume the viewer set, 0 to 1; the voice follows it. */
    readonly volume: number;
    /**
     * Lowers the programme's own sound to `level` of what the viewer set
     * (1 restores it) without changing the volume the viewer sees.
     */
    duck(level: number): void;
}

/** A `<video>` as the programme a voice-over speaks over. */
export function videoVoiceOutput(
    video: HTMLVideoElement
): LiveSubtitleVoiceOutput {
    return {
        get volume() {
            return readVideoVolume(video);
        },
        duck: (level) => duckVideo(video, level),
    };
}

/** The programme's sound under a spoken line, as a share of its volume. */
export const LIVE_SUBTITLE_DUCK_LEVEL = 0.18;
/** The programme comes back this long after the last word. */
const RESTORE_AFTER_MS = 350;
/** A line that has not reported its end this long after it is called over. */
const OVERDUE_MS = 1000;

interface Speaking {
    readonly clip: LiveSubtitleVoiceClip;
    readonly source: AudioBufferSourceNode;
    /** Context time at which sample 0 of the clip was, or would have been. */
    readonly origin: number;
    /** Wall clock by which the line is over even if the context stalled. */
    readonly deadline: number;
}

let sharedContext: AudioContext | null = null;

/** One audio context for every voice-over of the app, made on first use. */
function voiceContext(): AudioContext | null {
    if (!sharedContext && typeof AudioContext === 'function') {
        sharedContext = new AudioContext();
    }
    return sharedContext;
}

/**
 * Speaks the translated lines of one playback: one at a time, each when the
 * picture reaches its phrase, with the programme's own sound lowered under
 * it. It follows the session's tick; a paused picture pauses the line.
 */
export class LiveSubtitleVoice {
    private readonly queue = new LiveSubtitleVoiceQueue();
    private readonly context: AudioContext | null;
    private gain: GainNode | null = null;
    private speaking: Speaking | null = null;
    /** A line cut short by a pause, and how much of it was said. */
    private held: { clip: LiveSubtitleVoiceClip; offset: number } | null = null;
    private ducked = false;
    private restoreAt = 0;
    private stopped = false;

    constructor(
        private readonly output: LiveSubtitleVoiceOutput,
        context: AudioContext | null = voiceContext()
    ) {
        this.context = context;
        // Lets a player prepare whatever lowering its sound takes.
        output.duck(1);
    }

    /** Whether a line is being spoken (or is paused midway). */
    get active(): boolean {
        return this.speaking !== null || this.held !== null;
    }

    add(clip: LiveSubtitleVoiceClip, now: number): void {
        if (!this.stopped && this.context) {
            this.queue.add(clip, now);
        }
    }

    /** Called on every tick with the playhead and whether the picture runs. */
    update(now: number, playing: boolean): void {
        const context = this.context;
        if (this.stopped || !context) {
            return;
        }
        this.queue.prune(now);
        if (!playing) {
            this.hold();
            return;
        }
        if (context.state === 'suspended') {
            void context.resume().catch(() => undefined);
        }
        if (this.held) {
            const { clip, offset } = this.held;
            this.held = null;
            this.speak(clip, offset);
        }
        if (this.speaking && Date.now() > this.speaking.deadline) {
            // An audio context that never ran must not keep the sound low.
            this.cut(this.speaking);
            this.restoreAt = Date.now();
        }
        if (this.speaking) {
            if (this.gain) {
                this.gain.gain.value = this.output.volume;
            }
            return;
        }
        const next = this.queue.take(now);
        if (next) {
            this.speak(next, 0);
        } else if (this.ducked && Date.now() >= this.restoreAt) {
            this.ducked = false;
            this.output.duck(1);
        }
    }

    /** The viewer jumped to `now`: the line being spoken belongs elsewhere. */
    interrupt(now: number): void {
        this.silence();
        this.queue.rewind(now);
    }

    /** The stream was loaded again: its lines are for another clock. */
    clear(): void {
        this.silence();
        this.queue.clear();
    }

    stop(): void {
        if (this.stopped) {
            return;
        }
        this.clear();
        this.stopped = true;
        this.output.duck(1);
        this.gain?.disconnect();
        this.gain = null;
    }

    private speak(clip: LiveSubtitleVoiceClip, offset: number): void {
        const context = this.context;
        if (!context) {
            return;
        }
        try {
            const buffer = context.createBuffer(
                1,
                clip.pcm.length,
                clip.sampleRate
            );
            const samples = buffer.getChannelData(0);
            for (let index = 0; index < samples.length; index += 1) {
                samples[index] = clip.pcm[index] / 32768;
            }
            if (!this.gain) {
                this.gain = context.createGain();
                this.gain.connect(context.destination);
            }
            this.gain.gain.value = this.output.volume;
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(this.gain);
            source.onended = () => this.ended(source);
            source.start(0, offset);
            this.speaking = {
                clip,
                source,
                origin: context.currentTime - offset,
                deadline:
                    Date.now() +
                    (clip.pcm.length / clip.sampleRate - offset) * 1000 +
                    OVERDUE_MS,
            };
        } catch {
            // No sound device, or a clip the context will not take.
            this.speaking = null;
            return;
        }
        this.ducked = true;
        this.output.duck(LIVE_SUBTITLE_DUCK_LEVEL);
    }

    private ended(source: AudioBufferSourceNode): void {
        if (this.speaking?.source === source) {
            this.speaking = null;
            this.restoreAt = Date.now() + RESTORE_AFTER_MS;
        }
    }

    /** Stops the line for a pause; it goes on from the same word. */
    private hold(): void {
        const speaking = this.speaking;
        if (!speaking || !this.context) {
            return;
        }
        const offset = this.context.currentTime - speaking.origin;
        this.cut(speaking);
        if (offset < speaking.clip.pcm.length / speaking.clip.sampleRate) {
            this.held = { clip: speaking.clip, offset };
        }
    }

    private silence(): void {
        if (this.speaking) {
            this.cut(this.speaking);
        }
        this.held = null;
        if (this.ducked) {
            this.ducked = false;
            this.output.duck(1);
        }
    }

    private cut(speaking: Speaking): void {
        this.speaking = null;
        speaking.source.onended = null;
        try {
            speaking.source.stop();
        } catch {
            // It had ended by itself.
        }
        speaking.source.disconnect();
    }
}
