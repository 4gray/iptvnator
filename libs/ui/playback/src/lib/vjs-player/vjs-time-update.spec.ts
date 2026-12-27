import { vjsTimeUpdate } from './vjs-time-update';
import type { VideoJsPlayer } from './vjs-player.types';

type MpegTs = Parameters<typeof vjsTimeUpdate>[1];

const source = { src: 'https://example.test/stream', type: 'video/mp4' };

function playerAt(
    currentTime: number,
    duration: number,
    loadedEnd: number
): VideoJsPlayer {
    const video = document.createElement('video');
    Object.defineProperty(video, 'buffered', {
        value: { length: 1, start: () => 0, end: () => loadedEnd },
    });
    return {
        currentTime: () => currentTime,
        duration: () => duration,
        paused: () => false,
        seeking: () => false,
        tech: () => ({ el: () => video }),
    } as unknown as VideoJsPlayer;
}

function mpegTs(
    supported: boolean,
    archive: { position: number; duration: number } | null = null
): MpegTs {
    return {
        supports: () => supported,
        timeline: () =>
            archive && {
                position: () => archive.position,
                duration: () => archive.duration,
                seekTo: () => undefined,
            },
    } as unknown as MpegTs;
}

describe('vjsTimeUpdate', () => {
    it('reports the fixed end of a film', () => {
        expect(
            vjsTimeUpdate(playerAt(5, 734, 20), mpegTs(false), source)
        ).toEqual({
            currentTime: 5,
            duration: 734,
            playing: true,
            finiteSource: true,
        });
    });

    it.each([
        ['a live playlist', Infinity, false],
        ['an MPEG-TS stream, whose length is never known', 734, true],
    ])('reports no fixed end for %s', (_name, duration, isMpegTs) => {
        expect(
            vjsTimeUpdate(playerAt(5, duration, 20), mpegTs(isMpegTs), source)
        ).toEqual({ currentTime: 5, duration, playing: true });
    });

    it('uses the clock of an MPEG-TS archive', () => {
        expect(
            vjsTimeUpdate(
                playerAt(5, Infinity, 20),
                mpegTs(true, { position: 300, duration: 3600 }),
                source
            )
        ).toEqual({ currentTime: 300, duration: 3600, playing: true });
    });
});
