import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    PLAYBACK_SNIFF_BYTES,
    sniffPlaybackSourceKind,
} from './playback-content-sniff';
import { PlaybackSourceKind } from './playback-recommendation.model';
import { resolvePlaybackUrlSourceKind } from './playback-source-routing';

const text = (value: string) => new TextEncoder().encode(value);
const fixture = (path: string) =>
    new Uint8Array(readFileSync(join(process.cwd(), path))).subarray(
        0,
        PLAYBACK_SNIFF_BYTES
    );

function tsPackets(count: number, size = 188, prefix = 0): Uint8Array {
    const bytes = new Uint8Array(count * size);
    for (let packet = 0; packet < count; packet++) {
        bytes[packet * size + prefix] = 0x47;
    }
    return bytes;
}

function isoBox(type: string): Uint8Array {
    const bytes = new Uint8Array(32);
    bytes.set([0, 0, 0, 32], 0);
    bytes.set(text(type), 4);
    return bytes;
}

describe('sniffPlaybackSourceKind', () => {
    it('recognizes the synthetic MPEG-TS fixture', () => {
        expect(
            sniffPlaybackSourceKind(
                fixture('apps/xtream-mock-server/src/fixtures/live.mpegts')
            )
        ).toBe(PlaybackSourceKind.MpegTs);
    });

    it('recognizes the synthetic MP4 fixture', () => {
        expect(
            sniffPlaybackSourceKind(
                fixture('apps/xtream-mock-server/src/fixtures/live.mp4')
            )
        ).toBe(PlaybackSourceKind.Native);
    });

    it('recognizes the synthetic Matroska fixture', () => {
        expect(
            sniffPlaybackSourceKind(
                fixture('apps/xtream-mock-server/src/fixtures/episode.mkv')
            )
        ).toBe(PlaybackSourceKind.Native);
    });

    it.each([
        ['#EXTM3U\n#EXT-X-VERSION:3\n', 'plain'],
        ['﻿#EXTM3U\n', 'with a UTF-8 BOM'],
        ['\r\n  #EXTM3U\n', 'after blank lines'],
    ])('recognizes an HLS playlist %#: %s', (body) => {
        expect(sniffPlaybackSourceKind(text(body))).toBe(
            PlaybackSourceKind.Hls
        );
    });

    it('recognizes a DASH manifest with or without an XML prolog', () => {
        expect(
            sniffPlaybackSourceKind(
                text('<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash">')
            )
        ).toBe(PlaybackSourceKind.Dash);
        expect(sniffPlaybackSourceKind(text('<MPD type="dynamic">'))).toBe(
            PlaybackSourceKind.Dash
        );
    });

    it('does not call any XML document DASH', () => {
        expect(sniffPlaybackSourceKind(text('<?xml version="1.0"?><tv>'))).toBe(
            null
        );
    });

    it.each(['ftyp', 'styp', 'moov', 'moof', 'sidx'])(
        'treats an ISO-BMFF %s box as native media',
        (box) => {
            expect(sniffPlaybackSourceKind(isoBox(box))).toBe(
                PlaybackSourceKind.Native
            );
        }
    );

    it('recognizes 192-byte M2TS packets', () => {
        expect(sniffPlaybackSourceKind(tsPackets(3, 192, 4))).toBe(
            PlaybackSourceKind.MpegTs
        );
    });

    it('needs two TS packets, not a lone sync byte', () => {
        expect(sniffPlaybackSourceKind(tsPackets(1))).toBe(null);
        const noise = tsPackets(3);
        noise[188] = 0x00;
        expect(sniffPlaybackSourceKind(noise)).toBe(null);
    });

    it('lets the bytes win over a wrong Content-Type', () => {
        expect(
            sniffPlaybackSourceKind(tsPackets(3), 'application/x-mpegurl')
        ).toBe(PlaybackSourceKind.MpegTs);
        expect(sniffPlaybackSourceKind(text('#EXTM3U\n'), 'video/mp2t')).toBe(
            PlaybackSourceKind.Hls
        );
    });

    it.each([
        ['application/vnd.apple.mpegurl', PlaybackSourceKind.Hls],
        ['Application/X-MpegURL; charset=utf-8', PlaybackSourceKind.Hls],
        ['audio/mpegurl', PlaybackSourceKind.Hls],
        ['application/dash+xml', PlaybackSourceKind.Dash],
        ['video/mp2t', PlaybackSourceKind.MpegTs],
        ['video/mp4', PlaybackSourceKind.Native],
        ['video/webm', PlaybackSourceKind.Native],
        ['video/x-matroska', PlaybackSourceKind.Native],
    ])('falls back to Content-Type %s', (type, kind) => {
        expect(sniffPlaybackSourceKind(new Uint8Array(), type)).toBe(kind);
        expect(sniffPlaybackSourceKind(null, type)).toBe(kind);
    });

    it.each([
        'application/octet-stream',
        'text/html',
        'audio/mpeg',
        '',
        undefined,
    ])('stays undecided for inconclusive bytes and type %s', (type) => {
        expect(sniffPlaybackSourceKind(text('<html>'), type)).toBe(null);
    });
});

describe('resolvePlaybackUrlSourceKind with a learned engine', () => {
    it('prefers the override over the URL shape', () => {
        expect(
            resolvePlaybackUrlSourceKind(
                'https://example.test/live/user/pass/1',
                PlaybackSourceKind.Hls
            )
        ).toBe(PlaybackSourceKind.Hls);
        expect(
            resolvePlaybackUrlSourceKind(
                'https://example.test/live.m3u8',
                PlaybackSourceKind.MpegTs
            )
        ).toBe(PlaybackSourceKind.MpegTs);
    });

    it('keeps URL routing without one', () => {
        expect(
            resolvePlaybackUrlSourceKind(
                'https://example.test/live/user/pass/1',
                null
            )
        ).toBe(PlaybackSourceKind.MpegTs);
    });
});
