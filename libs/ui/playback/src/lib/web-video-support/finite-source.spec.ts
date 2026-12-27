import type { WebVideoControlsSource } from './web-video-source-tracks';
import { hasFixedLength, isFiniteWebSource } from './finite-source';

function media(duration: number, loadedEnd = 0): HTMLVideoElement {
    return {
        duration,
        buffered: { length: loadedEnd ? 1 : 0, end: () => loadedEnd },
    } as unknown as HTMLVideoElement;
}

function hls(live?: boolean): WebVideoControlsSource {
    return {
        kind: 'hls',
        hls: { latestLevelDetails: live === undefined ? null : { live } },
    } as unknown as WebVideoControlsSource;
}

describe('hasFixedLength', () => {
    it.each([
        ['a film', 734, 20, true],
        ['a live stream', Infinity, 20, false],
        ['unknown', NaN, 0, false],
        ['a file that grows while it is broadcast', 300, 295, false],
    ])('%s', (_name, duration, loadedEnd, expected) => {
        expect(hasFixedLength(media(duration, loadedEnd))).toBe(expected);
    });
});

describe('isFiniteWebSource', () => {
    it('believes the HLS manifest, not the finite live duration', () => {
        expect(isFiniteWebSource(hls(false), media(734))).toBe(true);
        expect(isFiniteWebSource(hls(true), media(734))).toBe(false);
        expect(isFiniteWebSource(hls(), media(734))).toBe(false);
    });

    it('asks Shaka whether a DASH stream is live', () => {
        const dash = (live: boolean) =>
            ({
                kind: 'shaka',
                session: { getPlayer: () => ({ isLive: () => live }) },
            }) as unknown as WebVideoControlsSource;

        expect(isFiniteWebSource(dash(false), media(734))).toBe(true);
        expect(isFiniteWebSource(dash(true), media(734))).toBe(false);
    });

    it('reads a native file and never trusts raw MPEG-TS', () => {
        expect(isFiniteWebSource({ kind: 'native' }, media(734))).toBe(true);
        expect(isFiniteWebSource({ kind: 'mpegts' }, media(734))).toBe(false);
        expect(isFiniteWebSource(null, media(734))).toBe(false);
    });
});
