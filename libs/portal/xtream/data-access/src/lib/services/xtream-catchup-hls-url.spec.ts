import {
    isXtreamCatchupHlsUrl,
    toXtreamCatchupTsUrl,
} from './xtream-catchup-hls-url';

const HLS =
    'http://demo.example/timeshift/demo/secret/60/2026-04-04:10-00/101.m3u8';
const TS =
    'http://demo.example/timeshift/demo/secret/60/2026-04-04:10-00/101.ts';
const LEGACY_HLS =
    'http://demo.example/streaming/timeshift.php?stream=101&extension=m3u8';

describe('xtream catch-up HLS URLs', () => {
    it('recognizes REST and legacy HLS catch-up URLs only', () => {
        expect(isXtreamCatchupHlsUrl(HLS)).toBe(true);
        expect(isXtreamCatchupHlsUrl(LEGACY_HLS)).toBe(true);
        expect(isXtreamCatchupHlsUrl(TS)).toBe(false);
        expect(isXtreamCatchupHlsUrl('not a url')).toBe(false);
    });

    it('turns an HLS catch-up URL into its MPEG-TS form', () => {
        expect(toXtreamCatchupTsUrl(HLS)).toBe(TS);
        expect(toXtreamCatchupTsUrl(LEGACY_HLS)).toBe(
            'http://demo.example/streaming/timeshift.php?stream=101&extension=ts'
        );
        expect(toXtreamCatchupTsUrl(TS)).toBeUndefined();
    });
});
