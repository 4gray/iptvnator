import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import {
    parseHlsAttributes,
    parseHlsPlaylist,
    selectBestHlsVariant,
    sequenceToIvBuffer,
} from './dvr-hls-parser';

describe('dvr-hls-parser', () => {
    it('parses master playlists and prefers highest-bandwidth muxed variant', () => {
        const master = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
            'low/index.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="aac"',
            'split-1080p/index.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"',
            'https://cdn.example.test/muxed-720p/index.m3u8',
        ].join('\n');

        const parsed = parseHlsPlaylist(
            master,
            'https://origin.example.test/live/master.m3u8'
        );
        expect(parsed.kind).toBe('master');
        if (parsed.kind !== 'master') throw new Error('expected master');

        expect(parsed.variants).toHaveLength(3);
        expect(parsed.variants[0].uri).toBe(
            'https://origin.example.test/live/low/index.m3u8'
        );
        const best = selectBestHlsVariant(parsed.variants);
        expect(best?.uri).toBe(
            'https://cdn.example.test/muxed-720p/index.m3u8'
        );
    });

    it('falls back to highest-bandwidth variant overall when all variants specify AUDIO', () => {
        const master = [
            '#EXTM3U',
            '#EXT-X-STREAM-INF:BANDWIDTH=1200000,AUDIO="a1"',
            'v1.m3u8',
            '#EXT-X-STREAM-INF:BANDWIDTH=3500000,AUDIO="a2"',
            'v2.m3u8',
        ].join('\n');

        const parsed = parseHlsPlaylist(
            master,
            'https://origin.example.test/master.m3u8'
        );
        if (parsed.kind !== 'master') throw new Error('expected master');
        expect(selectBestHlsVariant(parsed.variants)?.uri).toBe(
            'https://origin.example.test/v2.m3u8'
        );
    });

    it('tracks media sequence, AES-128 keys, IVs, EXT-X-MAP, and ENDLIST', () => {
        const media = [
            '#EXTM3U',
            '#EXT-X-TARGETDURATION:4',
            '#EXT-X-MEDIA-SEQUENCE:42',
            '#EXT-X-MAP:URI="init.mp4",BYTERANGE="720@0"',
            '#EXT-X-KEY:METHOD=AES-128,URI="/keys/k1.bin",IV=0x0000000000000000000000000000002a',
            '#EXTINF:4.0,',
            'seg42.m4s',
            '#EXT-X-KEY:METHOD=NONE',
            '#EXTINF:4.0,',
            'seg43.m4s',
            '#EXT-X-ENDLIST',
        ].join('\n');

        const parsed = parseHlsPlaylist(
            media,
            'https://stream.example.test/ch1/playlist.m3u8'
        );
        expect(parsed.kind).toBe('media');
        if (parsed.kind !== 'media') throw new Error('expected media');

        expect(parsed.targetDuration).toBe(4);
        expect(parsed.mediaSequence).toBe(42);
        expect(parsed.ended).toBe(true);
        expect(parsed.segments).toHaveLength(2);
        expect(parsed.segments[0]).toEqual({
            uri: 'https://stream.example.test/ch1/seg42.m4s',
            sequence: 42,
            map: {
                uri: 'https://stream.example.test/ch1/init.mp4',
                byteRange: { length: 720, offset: 0 },
            },
            key: {
                method: 'AES-128',
                uri: 'https://stream.example.test/keys/k1.bin',
                iv: Buffer.from('0000000000000000000000000000002a', 'hex'),
            },
        });
        expect(parsed.segments[1].sequence).toBe(43);
        expect(parsed.segments[1].key).toBeNull();
    });

    it('rejects SAMPLE-AES and non-EXTM3U content with DVR_UNSUPPORTED_STREAM_FORMAT', () => {
        expect(() =>
            parseHlsPlaylist('not a playlist', 'https://stream.example.test/a.m3u8')
        ).toThrow(
            expect.objectContaining({
                code: DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            })
        );

        const drmMedia = [
            '#EXTM3U',
            '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="https://drm.example.test/key"',
            '#EXTINF:4,',
            'seg1.ts',
        ].join('\n');
        expect(() =>
            parseHlsPlaylist(drmMedia, 'https://stream.example.test/a.m3u8')
        ).toThrow(
            expect.objectContaining({
                code: DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            })
        );

        const fairPlayMedia = [
            '#EXTM3U',
            '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://drm.example.test/key",KEYFORMAT="com.apple.streamingkeydelivery"',
            '#EXTINF:4,',
            'seg1.ts',
        ].join('\n');
        expect(() =>
            parseHlsPlaylist(fairPlayMedia, 'https://stream.example.test/a.m3u8')
        ).toThrow(
            expect.objectContaining({
                code: DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
            })
        );
    });

    it('parses quoted attributes with embedded commas and encodes 16-byte sequence IVs', () => {
        expect(
            parseHlsAttributes(
                'BANDWIDTH=1000,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="grp"'
            )
        ).toEqual({
            BANDWIDTH: '1000',
            CODECS: 'avc1.4d401f,mp4a.40.2',
            AUDIO: 'grp',
        });

        expect(sequenceToIvBuffer(258).toString('hex')).toBe(
            '00000000000000000000000000000102'
        );
    });
});
