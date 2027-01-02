import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import {
    embeddedMpvTimeUpdate,
    isFiniteEmbeddedMpvSource,
} from './embedded-mpv-finite-source';

function session(
    durationSeconds: number | null,
    positionSeconds: number,
    bufferedAheadSeconds?: number,
    status = 'playing'
): EmbeddedMpvSession {
    return {
        status,
        durationSeconds,
        positionSeconds,
        stats: { bufferedAheadSeconds },
    } as EmbeddedMpvSession;
}

describe('embeddedMpvTimeUpdate', () => {
    it('distinguishes a failure from a pause at the same position', () => {
        const position = { currentTime: 12, duration: 90, playing: false };
        expect(embeddedMpvTimeUpdate(session(90, 12, 0, 'paused'))).toEqual(
            position
        );
        expect(embeddedMpvTimeUpdate(session(90, 12, 0, 'error'))).toEqual({
            ...position,
            playbackFailed: true,
        });
    });
});

describe('isFiniteEmbeddedMpvSource', () => {
    it('recognizes a film right after it opened', () => {
        expect(isFiniteEmbeddedMpvSource(session(734, 0, 10))).toBe(true);
        // The Linux native view reports no buffer.
        expect(isFiniteEmbeddedMpvSource(session(734, 0))).toBe(true);
    });

    it.each([
        ['live: the duration is what was read so far', session(42, 2, 40)],
        ['live: the buffer report lags one segment', session(52, 2, 40)],
        ['live: a timestamp jump later on', session(9000, 600, 10)],
        ['live: no buffer report, a long backlog', session(90, 0)],
        ['no duration', session(null, 0, 10)],
        ['still loading', session(734, 0, 10, 'loading')],
        ['no session', null],
    ])('%s', (_name, value) => {
        expect(isFiniteEmbeddedMpvSource(value)).toBe(false);
    });
});
