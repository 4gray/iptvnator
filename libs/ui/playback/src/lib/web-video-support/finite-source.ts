import type { WebVideoControlsSource } from './web-video-source-tracks';

/**
 * A growing live file can report how much of it exists as its duration. A
 * film's end lies well beyond what is loaded, a live edge does not.
 */
const UNLOADED_TAIL_SECONDS = 30;

type TimedMedia = Pick<HTMLMediaElement, 'duration' | 'buffered'>;

/** Whether the media's end is known and lies beyond the loaded part. */
export function hasFixedLength(media: TimedMedia): boolean {
    const { duration, buffered } = media;
    if (!Number.isFinite(duration) || duration <= 0) return false;
    const loadedEnd = buffered?.length ? buffered.end(buffered.length - 1) : 0;
    return duration - loadedEnd > UNLOADED_TAIL_SECONDS;
}

/**
 * Whether a web engine plays a stream with a fixed end. The manifest decides
 * where there is one: hls.js gives a live playlist a finite `duration`, too.
 * mpegts.js never knows the length of what it plays.
 */
export function isFiniteWebSource(
    source: WebVideoControlsSource | null,
    video: HTMLVideoElement
): boolean {
    switch (source?.kind) {
        case 'hls':
            return source.hls.latestLevelDetails?.live === false;
        case 'shaka':
            return (
                source.session.getPlayer()?.isLive() === false &&
                Number.isFinite(video.duration)
            );
        case 'native':
            return hasFixedLength(video);
        default:
            return false;
    }
}
