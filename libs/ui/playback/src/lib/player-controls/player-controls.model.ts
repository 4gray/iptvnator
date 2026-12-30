import type { VideoFitMode } from './video-fit';
import type { Signal } from '@angular/core';
import type {
    PlayerPictureAdjustments,
    PlayerSubtitleStyle,
    SkipSegmentKind,
} from '@iptvnator/shared/interfaces';
import type { PlayerStreamStatsSource } from './player-stream-stats.model';

export type PlayerStatus =
    'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

/** Which controls an engine supports. A control is only rendered when its flag is true. */
export interface PlayerControlsCapabilities {
    seek: boolean; // scrub bar / ±10s (VOD)
    volume: boolean;
    audioTracks: boolean;
    subtitles: boolean;
    /** Loading an external subtitle file (.srt/.vtt, mpv also .ass). */
    externalSubtitles: boolean;
    /** Adjusting the subtitle timing offset for the current playback. */
    subtitleDelay: boolean;
    /** Adjusting subtitle text size and color. */
    subtitleStyle: boolean;
    /** Raising subtitles above their default position (`raisePercent`). */
    subtitlePosition: boolean;
    /** Manifest-driven: true only when the source exposes >1 video rendition. */
    qualityLevels: boolean;
    playbackSpeed: boolean;
    aspectRatio: boolean;
    videoFit: boolean;
    recording: boolean;
    pictureInPicture: boolean;
    fullscreen: boolean;
    seriesNavigation: boolean;
    /** Engine can report live stream data (resolution, frame rate, bitrate). */
    streamStats: boolean;
    /**
     * Live stream whose buffered data can be skipped to catch up with the
     * broadcast (the "jump to live" button). Engine-specific: Embedded MPV
     * enables it for live MPEG-TS only.
     */
    liveEdge: boolean;
    /**
     * Brightness/contrast/saturation/gamma/hue adjustment of the rendered
     * picture. The values are one app-wide preference; see `picture`.
     */
    pictureAdjust: boolean;
}

// Canonical shape lives in @iptvnator/shared/interfaces so the Electron main
// process validates IPC payloads against the identical contract.
export type { PlayerSubtitleStyle };

export interface PlayerTrack {
    id: number;
    label: string; // adapter pre-computes the display label
    selected: boolean;
    /** The language the stream reports for an audio or subtitle track. */
    language?: string;
    /** The title the stream itself gives the track, untranslated. */
    title?: string;
}

/**
 * `setQualityLevel(AUTO_QUALITY_LEVEL_ID)` re-enables the engine's adaptive
 * (ABR) selection, mirroring how `setSubtitleTrack(-1)` means "off".
 */
export const AUTO_QUALITY_LEVEL_ID = -1;

/**
 * Content title lines rendered over the player while the controls are visible
 * in fullscreen. Hosts pass display-ready strings; the controls never derive
 * them from playback data.
 */
export interface PlayerMediaTitle {
    /** Movie title, channel name, or series name. */
    primary: string;
    /** Optional second line, e.g. the "S01E03" label for series episodes. */
    secondary?: string | null;
    /**
     * Poster or channel logo address for the system's "now playing" card.
     * Never drawn by the controls themselves.
     */
    artworkUrl?: string | null;
}

/**
 * One stretch of the timeline the track draws as its own segment — a chapter
 * of a film, a programme of a catch-up recording. Hosts pass display-ready
 * titles; the controls clamp, order and gap-fill the list themselves.
 */
export interface PlayerTimelineSegment {
    startSeconds: number;
    endSeconds: number;
    /** Shown in the hover label as `Title · 12:40`; null for a plain gap. */
    title: string | null;
    /** A chapter of the file (a scene), as opposed to a programme. */
    chapter?: true;
}

/**
 * The episode after the current one, for the "Up next" card. Series hosts
 * build it from their episode list; the controls decide when to show it.
 */
export interface PlayerUpNextItem {
    /** `S01E03`. */
    label: string;
    title: string;
    thumbnailUrl: string | null;
    /** Whether playback will advance automatically at the end of the episode. */
    showCountdown?: boolean;
    /** Watch progress in percent (0–100); null when never started. */
    progressPercent: number | null;
}

/**
 * A stretch of an episode the viewer can jump past, for the "Skip intro"
 * button. The player host supplies it (today from the file's chapters);
 * the controls decide when the button shows and seek to `endSeconds` when it is pressed.
 */
export interface PlayerSkipSegment {
    /** The opening titles or a "previously on". */
    kind: SkipSegmentKind;
    startSeconds: number;
    endSeconds: number;
    /**
     * Seek past it on its own the first time playback enters it, offering
     * "Undo" instead of the button (the viewer's auto-skip preference,
     * resolved by the host).
     */
    autoSkip?: boolean;
}

export interface PlayerPreset<T> {
    value: T;
    label: string;
}

export interface PlayerRecordingState {
    active: boolean;
    /** Seconds since recording started; adapter computes via a 1s tick. */
    elapsedSeconds: number;
    /** Persistent status text (e.g. "Saved to …" / error). null when none. */
    message: string | null;
    /** Changes when recording ownership moves to another playback/session. */
    transitionKey?: string | null;
}

export interface PlayerControlsState {
    status: PlayerStatus;
    /** Loading/error text for the player surface; '' when nothing to show. */
    statusMessage: string;
    stalled: boolean;
    positionSeconds: number;
    durationSeconds: number | null;
    isLive: boolean;
    canSeek: boolean;
    volume: number; // 0..1
    audioTracks: PlayerTrack[];
    subtitleTracks: PlayerTrack[];
    /** True when a subtitle track is active (selected id !== null/off). */
    subtitlesEnabled: boolean;
    /** Current subtitle timing offset; positive shows subtitles later. */
    subtitleDelaySeconds: number;
    /** Current subtitle presentation preferences. */
    subtitleStyle: PlayerSubtitleStyle;
    /**
     * Per-level quality options ("1080p", …). A level reports `selected` only
     * while a manual selection is active; with ABR on, none is selected.
     */
    qualityLevels: PlayerTrack[];
    /** True while the engine picks the quality level itself (ABR/auto). */
    qualityAutoEnabled: boolean;
    playbackSpeed: number;
    speedPresets: ReadonlyArray<PlayerPreset<number>>;
    videoFit: VideoFitMode;
    aspectRatio: string;
    aspectPresets: ReadonlyArray<PlayerPreset<string>>;
    recording: PlayerRecordingState;
    pictureInPictureActive: boolean;
    canPictureInPicture: boolean;
    canPreviousEpisode: boolean;
    canNextEpisode: boolean;
    /** The app-wide picture adjustments the engine currently applies. */
    picture: PlayerPictureAdjustments;
}

/** Imperative command surface. All fire-and-forget (void). */
export interface PlayerControlsCommands {
    togglePlay(): void;
    seekTo(seconds: number): void;
    seekBy(deltaSeconds: number): void;
    setVolume(value: number): void; // 0..1
    setAudioTrack(id: number): void;
    setSubtitleTrack(id: number): void; // -1 = off
    discoverSubtitleTracks?(): void;
    /** Opens the engine's subtitle file picker; loads + selects the file. */
    addExternalSubtitleFile(): void;
    setSubtitleDelay(seconds: number): void;
    setSubtitleStyle(style: PlayerSubtitleStyle): void;
    setQualityLevel(id: number): void; // AUTO_QUALITY_LEVEL_ID (-1) = auto
    setPlaybackSpeed(speed: number): void;
    setAspectRatio(value: string): void;
    setVideoFit(mode: VideoFitMode): void;
    toggleRecording(): void;
    togglePictureInPicture(): void;
    /** Skips buffered live data so playback runs close to the broadcast. */
    jumpToLiveEdge(): void;
    /**
     * Changes picture adjustments live. `commit` persists the result: the
     * controls send `false` while a slider moves and `true` on release.
     */
    setPictureAdjustments(
        values: Partial<PlayerPictureAdjustments>,
        commit: boolean
    ): void;
}

/**
 * What any engine implements to drive the shared controls. Intentionally has NO
 * component-lifecycle assumptions — a controller may live above the router
 * (background-playback readiness, subissue 04). Episode navigation and
 * fullscreen are NOT here: they are controls-component outputs / DOM affordances.
 */
export interface PlayerController {
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly state: Signal<PlayerControlsState>;
    readonly commands: PlayerControlsCommands;
    /**
     * Optional live stream diagnostics behind the controls' info popover.
     * Absent (or paired with a false `streamStats` capability) means the
     * engine reports nothing and the info button is not rendered.
     */
    readonly streamStats?: PlayerStreamStatsSource;
}
