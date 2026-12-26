import {
    LIVE_SUBTITLE_SAMPLE_RATE,
    LiveSubtitleCueStore,
    type LiveSubtitleSourceLanguage,
    createLiveSubtitleStartMessage,
} from '@iptvnator/playback/util';
import { LiveSubtitleAudioPipeline } from './live-subtitle-audio-pipeline';
import {
    type LiveSubtitleCapture,
    type LiveSubtitleCaptureStarter,
    startLiveSubtitleCapture,
} from './live-subtitle-element-capture';
import { LiveSubtitleEngineClient } from './live-subtitle-engine-client';
import type { LiveSubtitleClock, LiveSubtitleFeed } from './live-subtitle-feed';
import { LiveSubtitleHold } from './live-subtitle-hold';
import { LiveSubtitleLateLines } from './live-subtitle-late-lines';
import type { LiveSubtitleAudioFrame } from './live-subtitle-pcm-stage';
import { LiveSubtitleVoice, videoVoiceOutput } from './live-subtitle-voice';
import type { MediaSourceTap } from './media-source-tap';

export type LiveSubtitleProblem =
    /** The engine does not answer at its address. */
    | 'engine-unreachable'
    /** The engine answered with an error. */
    | 'engine-error'
    /** Neither Media Source buffers nor the element's sound can be read. */
    | 'unsupported-source'
    /** The stream's audio format cannot be read. */
    | 'unsupported-audio'
    | 'decode-error';

export type LiveSubtitleStatus =
    | { readonly kind: 'connecting' }
    /** Connected; no audio has been read from the player yet. */
    | { readonly kind: 'waiting' }
    /** A live picture is held back so the translation gets ahead of it. */
    | { readonly kind: 'holding'; readonly seconds: number }
    /** Audio flows; no phrase has come back yet. */
    | { readonly kind: 'listening'; readonly late?: boolean }
    | { readonly kind: 'running' }
    | { readonly kind: 'problem'; readonly problem: LiveSubtitleProblem };

export interface LiveSubtitleView {
    /** The cue to show now, or `null`. */
    readonly text: string | null;
    readonly status: LiveSubtitleStatus;
}

export interface LiveSubtitleSessionConfig {
    /** What is read: a `<video>` and its buffers, or a player's own feed. */
    readonly source:
        | { readonly video: HTMLVideoElement; readonly tap: MediaSourceTap }
        | { readonly feed: LiveSubtitleFeed };
    readonly engineUrl: string;
    readonly sourceLanguage: LiveSubtitleSourceLanguage;
    readonly targetLanguage: string;
    readonly isLive: () => boolean;
    /** How far a live picture runs behind its audio; 0 never holds it. */
    readonly leadSeconds: number;
    /** Speak each line over the programme's lowered sound. */
    readonly voice?: boolean;
    readonly onView: (view: LiveSubtitleView) => void;
    /**
     * Asks the host to load the media again so that its sound may be read
     * (see `LiveSubtitleCapture`); `false` when it cannot.
     */
    readonly reloadReadable?: () => boolean;
    /** Injectable for specs. */
    readonly capture?: LiveSubtitleCaptureStarter;
    readonly webSocket?: typeof WebSocket;
    readonly audioContext?: AudioContext;
    readonly codecs?: ConstructorParameters<
        typeof LiveSubtitleAudioPipeline
    >[0]['codecs'];
}

const TICK_MS = 100;
/** Playback without a Media Source for this long is not going to get one. */
const NO_SOURCE_AFTER_MS = 4000;
/** How long a reload that makes the sound readable may take. */
const RELOAD_WAIT_MS = 15_000;
const CAPTURE_RETRY_MS = 500;
/** The last delay repeats: the engine may be started at any time. */
const RECONNECT_DELAYS_MS = [2000, 5000, 10000, 20000];
/** Buffered audio this far behind the playhead is not worth recognizing. */
const BEHIND_PLAYHEAD_SECONDS = 1;

/**
 * Live subtitles for one playback: taps the audio a `<video>` buffers (or
 * takes it from the feed of a player that has none), sends it to the engine,
 * keeps the cues that come back and reports which one is due at the playhead.
 * Everything ends with `stop()`.
 */
export class LiveSubtitleSession {
    private readonly clock: LiveSubtitleClock;
    private readonly feed: LiveSubtitleFeed | null;
    private readonly cues = new LiveSubtitleCueStore();
    private readonly lateLines = new LiveSubtitleLateLines();
    private pipeline: LiveSubtitleAudioPipeline;
    /** Set when the element's own sound is read instead of the tap. */
    private capture: LiveSubtitleCapture | null = null;
    private captureTriedAt = 0;
    private reloadAskedAt = 0;
    private readonly hold: LiveSubtitleHold;
    private readonly voice: LiveSubtitleVoice | null;
    private client: LiveSubtitleEngineClient | null = null;
    private unsubscribe: (() => void) | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private reconnects = 0;
    private readonly startedAt = Date.now();
    private lastAudioAt = 0;
    private connected = false;
    private heardCue = false;
    private problem: LiveSubtitleProblem | null = null;
    private lastView = '';
    /** Audio was decoded while no engine was there to take it. */
    private missedAudio = false;
    private stopped = false;
    /**
     * Once the stream was loaded again: how far its new clock was sent to
     * the engine. A line past that is the phrase the break cut off, which
     * the engine still answers with its time on the old clock.
     */
    private heardSinceReload: number | null = null;
    private readonly onSeeking = () => {
        this.voice?.interrupt(this.clock.currentTime);
        this.resync();
    };
    /** A stream that was loaded again may count its time from zero. */
    private readonly onEmptied = () => {
        this.cues.clear();
        this.lateLines.clear();
        this.voice?.clear();
        this.heardSinceReload = 0;
        if (this.problem === 'unsupported-source') {
            this.problem = null;
        }
    };

    constructor(private readonly config: LiveSubtitleSessionConfig) {
        const source = config.source;
        this.feed = 'feed' in source ? source.feed : null;
        this.clock = 'feed' in source ? source.feed : source.video;
        this.pipeline = this.createPipeline();
        this.hold = new LiveSubtitleHold(this.clock, config.leadSeconds);
        this.voice = config.voice
            ? new LiveSubtitleVoice(
                  'feed' in source
                      ? source.feed
                      : videoVoiceOutput(source.video),
                  config.audioContext
              )
            : null;
        this.clock.addEventListener('seeking', this.onSeeking);
        this.feed?.addEventListener('emptied', this.onEmptied);
        this.connect();
        this.feed?.start(
            (frame) => this.handleAudio(frame),
            () => this.setProblem('unsupported-source')
        );
        this.timer = setInterval(() => this.tick(), TICK_MS);
        this.tick();
    }

    private createPipeline(): LiveSubtitleAudioPipeline {
        return new LiveSubtitleAudioPipeline({
            codecs: this.config.codecs,
            onAudio: (frame) => this.handleAudio(frame),
            onIssue: (issue) => this.setProblem(issue),
        });
    }

    private handleAudio(frame: LiveSubtitleAudioFrame): void {
        this.lastAudioAt = Date.now();
        const end =
            frame.mediaTime + frame.pcm.length / LIVE_SUBTITLE_SAMPLE_RATE;
        // A replay starts with audio the picture has passed.
        if (end < this.clock.currentTime - BEHIND_PLAYHEAD_SECONDS) {
            return;
        }
        if (this.client) {
            this.client.sendAudio(frame);
            if (this.heardSinceReload !== null) {
                this.heardSinceReload = Math.max(this.heardSinceReload, end);
            }
        } else {
            this.missedAudio = true;
        }
    }

    /**
     * Starts again from the audio buffered around the playhead: after a
     * seek, and when the engine comes back, what was sent before is of no
     * use. The tap replays what the player still holds.
     */
    private resync(): void {
        if (this.stopped) {
            return;
        }
        // Cues stay: after a seek back they show at once, and what the
        // engine hears again replaces them.
        this.lateLines.clear();
        const missed = this.missedAudio;
        this.missedAudio = false;
        if (this.feed) {
            // It follows a seek by itself and skips what was sent before.
            if (missed) {
                this.feed.restart();
            }
            return;
        }
        if (this.capture) {
            // Nothing to replay: the element is heard only as it plays.
            this.capture.reanchor();
            return;
        }
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.pipeline.close();
        this.pipeline = this.createPipeline();
    }

    stop(): void {
        if (this.stopped) {
            return;
        }
        this.stopped = true;
        this.clock.removeEventListener('seeking', this.onSeeking);
        this.feed?.removeEventListener('emptied', this.onEmptied);
        this.feed?.stop();
        if (this.timer !== null) {
            clearInterval(this.timer);
        }
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
        }
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.client?.close();
        this.client = null;
        this.pipeline.close();
        this.capture?.stop();
        this.capture = null;
        this.hold.release();
        this.voice?.stop();
        this.cues.clear();
        this.lateLines.clear();
    }

    private connect(): void {
        this.connected = false;
        this.client = new LiveSubtitleEngineClient({
            url: this.config.engineUrl,
            start: createLiveSubtitleStartMessage(
                LIVE_SUBTITLE_SAMPLE_RATE,
                this.config.sourceLanguage,
                this.config.targetLanguage,
                this.voice !== null
            ),
            webSocket: this.config.webSocket,
            onReady: () => {
                this.connected = true;
                this.reconnects = 0;
                if (
                    this.problem === 'engine-unreachable' ||
                    this.problem === 'engine-error'
                ) {
                    this.problem = null;
                }
                if (this.missedAudio) {
                    this.resync();
                }
            },
            onCue: (cue) => this.addCue(cue.start, cue.end, cue.text),
            onVoice: (clip) => {
                if (!this.cutOffByReload(clip.start)) {
                    this.voice?.add(clip, this.clock.currentTime);
                }
            },
            onEngineError: () => this.setProblem('engine-error'),
            onDisconnected: () => this.handleDisconnect(),
        });
    }

    private handleDisconnect(): void {
        if (this.stopped) {
            return;
        }
        this.connected = false;
        this.client = null;
        // Whatever the lost connection had queued never reached the engine.
        this.missedAudio = true;
        if (this.problem !== 'engine-error') {
            this.setProblem('engine-unreachable');
        }
        const delay =
            RECONNECT_DELAYS_MS[
                Math.min(this.reconnects, RECONNECT_DELAYS_MS.length - 1)
            ];
        this.reconnects += 1;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.stopped) {
                this.connect();
            }
        }, delay);
    }

    private setProblem(problem: LiveSubtitleProblem): void {
        this.problem = problem;
        this.hold.release();
    }

    /** A phrase the reload cut off still carries its time on the old clock. */
    private cutOffByReload(start: number): boolean {
        return this.heardSinceReload !== null && start > this.heardSinceReload;
    }

    private addCue(start: number, end: number, text: string): void {
        if (this.cutOffByReload(start)) {
            return;
        }
        const now = this.clock.currentTime;
        this.heardCue = true;
        const late = LiveSubtitleLateLines.isLate(start, now);
        // Heard before (the viewer went back): its cue is already in place.
        const known = late && this.cues.covers(start, end);
        this.cues.add(start, end, text);
        if (late && !known) {
            this.lateLines.add(now, start, end, text);
        }
    }

    /**
     * Without a Media Source there is nothing to tap: listen to the element
     * itself. Media loaded without permission to read it is loaded again by
     * the host, once; the capture then starts on the reloaded media.
     */
    private startCapture(video: HTMLVideoElement): void {
        const now = Date.now();
        if (now - this.captureTriedAt < CAPTURE_RETRY_MS) {
            return;
        }
        this.captureTriedAt = now;
        const start = this.config.capture ?? startLiveSubtitleCapture;
        const capture = start(video, (frame) => this.handleAudio(frame));
        if (typeof capture === 'object') {
            this.capture = capture;
            return;
        }
        if (capture === 'cross-origin' && !this.reloadAskedAt) {
            if (this.config.reloadReadable?.()) {
                this.reloadAskedAt = now;
                return;
            }
        }
        if (
            capture === 'unsupported' ||
            !this.reloadAskedAt ||
            now - this.reloadAskedAt > RELOAD_WAIT_MS
        ) {
            this.setProblem('unsupported-source');
        }
    }

    /** Finds the audio of a `<video>`: its buffers, else the element. */
    private listen(): void {
        const source = this.config.source;
        if ('feed' in source || this.unsubscribe || this.capture) {
            return;
        }
        const { video, tap } = source;
        this.unsubscribe = tap.subscribe(video, (chunk) =>
            this.pipeline.push(chunk)
        );
        if (
            !this.unsubscribe &&
            !this.problem &&
            video.readyState >= 2 &&
            (isPlainSource(video) ||
                Date.now() - this.startedAt > NO_SOURCE_AFTER_MS)
        ) {
            this.startCapture(video);
        }
    }

    private tick(): void {
        if (this.stopped) {
            return;
        }
        this.listen();
        if (Date.now() - this.lastAudioAt > 300) {
            this.pipeline.flush();
            this.capture?.flush();
        }
        const audioEnd = (this.feed ?? this.capture ?? this.pipeline).endTime;
        // A captured element cannot be heard ahead, so holding it is no use.
        const holdSeconds =
            this.problem || !this.connected || this.capture
                ? null
                : this.hold.update(audioEnd, this.config.isLive());
        const time = this.clock.currentTime;
        this.cues.prune(time);
        this.lateLines.prune(time);
        this.voice?.update(time, !this.clock.paused);
        const text =
            (this.lateLines.activeAt(time) ?? this.cues.activeAt(time))?.text ??
            null;
        const status = this.status(audioEnd, holdSeconds);
        const signature = `${text ?? ''}\u0000${JSON.stringify(status)}`;
        if (signature !== this.lastView) {
            this.lastView = signature;
            this.config.onView({ text, status });
        }
    }

    private status(
        audioEnd: number | null,
        holdSeconds: number | null
    ): LiveSubtitleStatus {
        if (this.problem) {
            return { kind: 'problem', problem: this.problem };
        }
        if (!this.connected) {
            return { kind: 'connecting' };
        }
        if (holdSeconds !== null) {
            return { kind: 'holding', seconds: Math.ceil(holdSeconds) };
        }
        if (audioEnd === null) {
            return { kind: 'waiting' };
        }
        if (this.heardCue) {
            return { kind: 'running' };
        }
        return this.capture
            ? { kind: 'listening', late: true }
            : { kind: 'listening' };
    }
}

/** A file the element loads by itself; a Media Source shows as `blob:`. */
function isPlainSource(video: HTMLVideoElement): boolean {
    const source = video.currentSrc;
    return !!source && !source.startsWith('blob:') && video.srcObject == null;
}
