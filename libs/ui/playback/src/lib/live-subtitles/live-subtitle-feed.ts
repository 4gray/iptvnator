import type { LiveSubtitleAudioFrame } from './live-subtitle-pcm-stage';
import type { LiveSubtitleVoiceOutput } from './live-subtitle-voice';

/** The part of a `<video>` live subtitles need to follow playback. */
export interface LiveSubtitleClock {
    readonly currentTime: number;
    readonly paused: boolean;
    pause(): void;
    play(): Promise<void>;
    addEventListener(type: 'play' | 'seeking', listener: () => void): void;
    removeEventListener(type: 'play' | 'seeking', listener: () => void): void;
}

/** A player without a `<video>` that hands out its sound ahead of playback. */
export interface LiveSubtitleFeed
    extends LiveSubtitleClock, LiveSubtitleVoiceOutput {
    /** Media time the sound handed out so far reaches. */
    readonly endTime: number | null;
    start(
        onAudio: (frame: LiveSubtitleAudioFrame) => void,
        onUnavailable: () => void
    ): void;
    /** Hands out the sound from the playhead on once more. */
    restart(): void;
    stop(): void;
    /**
     * `emptied`: the stream was loaded again and its clock may have started
     * over, as on a `<video>`.
     */
    addEventListener(
        type: 'play' | 'seeking' | 'emptied',
        listener: () => void
    ): void;
    removeEventListener(
        type: 'play' | 'seeking' | 'emptied',
        listener: () => void
    ): void;
}
