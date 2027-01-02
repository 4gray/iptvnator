import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

/** Far more than the lag between mpv's duration and buffer reports. */
const UNLOADED_TAIL_SECONDS = 60;

/**
 * Stands in for the buffer where the engine does not report it (the Linux
 * native view); live streams open with well under a minute of backlog.
 */
const UNKNOWN_BUFFER_SECONDS = 120;

/**
 * A film shows its length as soon as it opens. Later evidence is ignored: a
 * timestamp jump in a broadcast can move mpv's duration by hours.
 */
const EVIDENCE_WINDOW_SECONDS = 60;

/**
 * Whether mpv plays a stream with a fixed end. `duration` alone does not say
 * so: for a live stream mpv reports the end of what it has read so far. A
 * film's end lies well beyond that point.
 */
export function isFiniteEmbeddedMpvSource(
    session: EmbeddedMpvSession | null | undefined
): boolean {
    const duration = session?.durationSeconds;
    const bufferedAhead =
        session?.stats?.bufferedAheadSeconds ?? UNKNOWN_BUFFER_SECONDS;
    return (
        session?.status === 'playing' &&
        typeof duration === 'number' &&
        session.positionSeconds < EVIDENCE_WINDOW_SECONDS &&
        duration - session.positionSeconds - bufferedAhead >
            UNLOADED_TAIL_SECONDS
    );
}

/** What Embedded MPV reports to its host for one session snapshot. */
export function embeddedMpvTimeUpdate(
    session: EmbeddedMpvSession
): PlayerTimeUpdate {
    return {
        currentTime: session.positionSeconds,
        duration: session.durationSeconds ?? 0,
        playing: session.status === 'playing',
        ...(session.status === 'error' ? { playbackFailed: true } : {}),
        ...(isFiniteEmbeddedMpvSource(session) ? { finiteSource: true } : {}),
    };
}
