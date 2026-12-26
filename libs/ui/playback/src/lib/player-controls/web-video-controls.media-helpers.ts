import type { PlayerStatus } from './player-controls.model';

const HAVE_FUTURE_DATA = 3;
const NETWORK_EMPTY = 0;

export interface WebVideoMetadataOptions {
    isLive?: () => boolean;
    /**
     * Optional corrected duration source. Some engines (e.g. Video.js mpegts
     * raw-TS VOD) report the real duration on the player, not on the `<video>`
     * element — whose `duration` stays `Infinity` and would be misread as live.
     * Every returned value except `NaN` is authoritative; `NaN` falls back to
     * `video.duration`.
     */
    getDuration?: () => number;
    /**
     * Optional engine-owned timeline that replaces the element's clock and
     * seeking, e.g. an MPEG-TS archive that reopens its stream to seek
     * (`ArchiveSeekSource`). `null` while the engine has none.
     */
    getTimeline?: () => WebVideoTimeline | null;
}

/** Position, length and seeking on a timeline the engine owns. */
export interface WebVideoTimeline {
    position(): number;
    duration(): number;
    seekTo(seconds: number): void;
}

export const WEB_VIDEO_EVENTS = [
    'loadstart',
    'emptied',
    'progress',
    'stalled',
    'seeking',
    'seeked',
    'play',
    'pause',
    'timeupdate',
    'durationchange',
    'volumechange',
    'ratechange',
    'loadedmetadata',
    'loadeddata',
    'canplay',
    'ended',
    'waiting',
    'playing',
    'error',
    'enterpictureinpicture',
    'leavepictureinpicture',
] as const;

export function toggleVideoPlay(video: HTMLVideoElement | null): void {
    if (!video) {
        return;
    }
    if (video.paused || video.ended) {
        void video.play().catch(() => undefined);
    } else {
        video.pause();
    }
}

export function applyVideoCurrentTime(
    video: HTMLVideoElement | null,
    seconds: number,
    getDuration: () => number
): void {
    if (!video || !Number.isFinite(seconds)) {
        return;
    }
    const duration = getDuration();
    const upperBound = Number.isFinite(duration) ? duration : seconds;
    try {
        video.currentTime = Math.max(0, Math.min(seconds, upperBound));
    } catch {
        // Some media implementations reject writes while changing source.
    }
}

/** The playback position, on the engine's timeline when it owns one. */
export function readVideoPosition(
    video: HTMLVideoElement,
    options: WebVideoMetadataOptions
): number {
    const position =
        options.getTimeline?.()?.position() ?? video.currentTime ?? 0;
    return Math.max(0, position);
}

/** Whether seeking is possible now; an engine timeline seeks anywhere. */
export function canSeekVideo(
    video: HTMLVideoElement,
    options: WebVideoMetadataOptions,
    isLive: boolean,
    duration: number | null
): boolean {
    if (isLive || (duration ?? 0) <= 0) return false;
    return !!options.getTimeline?.() || hasSeekableRange(video);
}

/** Seeks on the engine's timeline when it owns one, else on the element. */
export function seekVideoTo(
    video: HTMLVideoElement | null,
    options: WebVideoMetadataOptions,
    seconds: number
): void {
    const timeline = options.getTimeline?.();
    if (!timeline) {
        applyVideoCurrentTime(video, seconds, () =>
            readVideoDuration(video, options)
        );
        return;
    }
    if (!Number.isFinite(seconds)) return;
    const duration = timeline.duration();
    const upperBound = Number.isFinite(duration) ? duration : seconds;
    timeline.seekTo(Math.max(0, Math.min(seconds, upperBound)));
}

export function applyVideoVolume(
    video: HTMLVideoElement | null,
    value: number
): void {
    if (!video || !Number.isFinite(value)) {
        return;
    }
    const clamped = Math.max(0, Math.min(1, value));
    const ducked = duckedVideos.get(video);
    try {
        if (ducked) {
            ducked.volume = clamped;
        }
        video.volume = clamped * (ducked?.level ?? 1);
        video.muted = clamped <= 0;
    } catch {
        // Ignore transient native media setter failures.
    }
}

export function applyVideoSpeed(
    video: HTMLVideoElement | null,
    speed: number
): void {
    if (video && Number.isFinite(speed) && speed > 0) {
        try {
            video.playbackRate = speed;
        } catch {
            // Ignore transient native media setter failures.
        }
    }
}

export function applyTrackSelection<T = number>(
    setter: ((value: T) => void | Promise<void>) | undefined,
    id: T,
    refresh: () => void
): void {
    if (!setter) {
        return;
    }
    try {
        const result = setter(id);
        if (result) {
            void result.then(refresh, () => undefined);
            return;
        }
        refresh();
    } catch {
        // Engine adapters may reject selection while changing source.
    }
}

export function isVideoStalled(video: HTMLVideoElement | null): boolean {
    if (!video || video.readyState === undefined) {
        return false;
    }
    return !video.paused && !video.ended && video.readyState < HAVE_FUTURE_DATA;
}

export function normalizeVideoDuration(
    duration: number,
    isLive: boolean
): number | null {
    if (isLive || !Number.isFinite(duration) || duration <= 0) {
        return null;
    }
    return duration;
}

function hasSeekableRange(video: HTMLVideoElement | null): boolean {
    try {
        return (video?.seekable?.length ?? 0) > 0;
    } catch {
        return false;
    }
}

export function readVideoVolume(video: HTMLVideoElement | null): number {
    if (!video) {
        return 1;
    }
    return video.muted ? 0 : (duckedVideos.get(video)?.volume ?? video.volume);
}

/** Elements whose sound is lowered: the volume the viewer set, and by how much. */
const duckedVideos = new WeakMap<
    HTMLVideoElement,
    { volume: number; level: number }
>();

/**
 * Lowers an element's sound to `level` of the volume the viewer set (a
 * voice-over speaks over it); 1 restores it. While lowered, the element's
 * own `volume` is not what the viewer chose: read it with
 * `readVideoVolume`, and do not store it (`isVideoDucked`).
 */
export function duckVideo(video: HTMLVideoElement, level: number): void {
    const ducked = duckedVideos.get(video);
    const volume = ducked?.volume ?? video.volume;
    try {
        if (level >= 1) {
            if (ducked) {
                video.volume = volume;
                duckedVideos.delete(video);
            }
            return;
        }
        duckedVideos.set(video, { volume, level });
        video.volume = volume * Math.max(0, level);
    } catch {
        // Ignore transient native media setter failures.
    }
}

export function isVideoDucked(video: HTMLVideoElement | null): boolean {
    return !!video && duckedVideos.has(video);
}

export function readVideoDuration(
    video: HTMLVideoElement | null,
    options: WebVideoMetadataOptions
): number {
    const timeline = options.getTimeline?.();
    if (timeline) {
        return timeline.duration();
    }
    if (options.getDuration) {
        const duration = options.getDuration();
        if (!Number.isNaN(duration)) {
            return duration;
        }
    }
    return video?.duration ?? NaN;
}

export function readVideoIsLive(
    video: HTMLVideoElement | null,
    options: WebVideoMetadataOptions
): boolean {
    return options.isLive
        ? options.isLive()
        : readVideoDuration(video, options) === Number.POSITIVE_INFINITY;
}

export function mapVideoStatus(video: HTMLVideoElement | null): PlayerStatus {
    if (!video) {
        return 'idle';
    }
    if (video.error) {
        return 'error';
    }
    if (video.ended) {
        return 'ended';
    }
    if (video.networkState === NETWORK_EMPTY) {
        return 'idle';
    }
    if (video.paused) {
        return 'paused';
    }
    return video.readyState < HAVE_FUTURE_DATA ? 'loading' : 'playing';
}
