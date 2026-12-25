import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMpegTsVideoCodec } from './mpegts-video-codec';

const fixture = (name: string) =>
    new Uint8Array(
        readFileSync(
            join(process.cwd(), 'apps/xtream-mock-server/src/fixtures', name)
        )
    );

function packet(pid: number, section: number[]): number[] {
    const bytes = [0x47, 0x40 | (pid >> 8), pid & 0xff, 0x10, 0, ...section];
    return [...bytes, ...new Array(188 - bytes.length).fill(0xff)];
}

/** PAT -> PMT on PID 0x100, then one entry per stream type. */
function transportStream(...streamTypes: number[]): Uint8Array {
    const entries = streamTypes.flatMap((type) => [type, 0xe1, 0x01, 0xf0, 0]);
    const crc = [0, 0, 0, 0];
    const pat = [0, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xe1, 0x00, ...crc];
    const pmt = [
        ...[2, 0xb0, 13 + entries.length, 0, 1, 0xc1, 0, 0],
        ...[0xe1, 0x01, 0xf0, 0, ...entries, ...crc],
    ];
    return new Uint8Array([...packet(0, pat), ...packet(0x100, pmt)]);
}

describe('readMpegTsVideoCodec', () => {
    it.each([
        ['hevc.mpegts', 'hevc'],
        ['live.mpegts', 'h264'],
        ['live.mp4', null],
    ])('reads FFmpeg output %s as %s', (name, codec) => {
        expect(readMpegTsVideoCodec(fixture(name))).toBe(codec);
    });

    it('prefers H.264 when a program declares both codecs', () => {
        expect(readMpegTsVideoCodec(transportStream(0x24, 0x0f, 0x1b))).toBe(
            'h264'
        );
    });

    it('names no codec for an audio rendition', () => {
        expect(readMpegTsVideoCodec(transportStream(0x0f))).toBeNull();
    });

    it('finds the first packet after leading bytes', () => {
        const stream = transportStream(0x0f, 0x24);
        expect(readMpegTsVideoCodec(new Uint8Array([1, 2, 3, ...stream]))).toBe(
            'hevc'
        );
    });

    it('returns null for empty, encrypted and truncated input', () => {
        expect(readMpegTsVideoCodec(new Uint8Array())).toBeNull();
        expect(
            readMpegTsVideoCodec(new Uint8Array(4096).map((_, i) => i * 31))
        ).toBeNull();
        expect(
            readMpegTsVideoCodec(transportStream(0x24).subarray(0, 300))
        ).toBeNull();
    });
});
