import { PlaybackSourceKind } from './playback-recommendation.model';
import type { PlaybackUrlSourceKind } from './playback-source-routing';

/**
 * Bytes a caller should read from the start of a response before sniffing.
 * Covers the 7-byte HLS tag, MP4 `ftyp`, the EBML magic and three 188-byte
 * MPEG-TS packets (or two 192-byte M2TS packets) with room for a BOM.
 */
export const PLAYBACK_SNIFF_BYTES = 1024;

const MPEG_TS_SYNC_BYTE = 0x47;
const ISO_BMFF_BOXES: ReadonlySet<string> = new Set([
    'ftyp',
    'styp',
    'moov',
    'moof',
    'sidx',
]);

/**
 * Names the engine family for a response from what it actually starts with,
 * not from the URL it came from (#1959, #2429). The first bytes decide; the
 * `Content-Type` is only consulted when the bytes are inconclusive, because
 * IPTV servers label raw MPEG-TS as `application/octet-stream`, `audio/mpeg`
 * or `text/html` often enough that the header alone is not evidence.
 *
 * Returns `null` when neither identifies a container this app can route.
 */
export function sniffPlaybackSourceKind(
    head: Uint8Array | null | undefined,
    contentType?: string | null
): PlaybackUrlSourceKind | null {
    return (
        (head && head.length ? sniffBytes(head) : null) ??
        sniffContentType(contentType)
    );
}

function sniffBytes(head: Uint8Array): PlaybackUrlSourceKind | null {
    if (isMpegTs(head)) {
        return PlaybackSourceKind.MpegTs;
    }
    if (head.length >= 8 && ISO_BMFF_BOXES.has(ascii(head, 4, 8))) {
        return PlaybackSourceKind.Native;
    }
    if (
        head.length >= 4 &&
        head[0] === 0x1a &&
        head[1] === 0x45 &&
        head[2] === 0xdf &&
        head[3] === 0xa3
    ) {
        // EBML: Matroska / WebM.
        return PlaybackSourceKind.Native;
    }
    const text = leadingText(head);
    if (text.startsWith('#EXTM3U')) {
        return PlaybackSourceKind.Hls;
    }
    if (
        (text.startsWith('<?xml') || text.startsWith('<MPD')) &&
        text.includes('<MPD')
    ) {
        return PlaybackSourceKind.Dash;
    }
    return null;
}

/**
 * Sync byte at the start of at least two consecutive packets. One sync byte
 * alone is a 1-in-256 coincidence for any binary payload; requiring the
 * next packet too keeps an MP3 or a random blob from being called TS.
 */
function isMpegTs(head: Uint8Array): boolean {
    for (const [offset, size] of [
        [0, 188],
        [4, 192],
    ] as const) {
        const packets = Math.min(3, Math.floor((head.length - offset) / size));
        if (packets < 2) continue;
        let synced = true;
        for (let packet = 0; packet < packets; packet++) {
            if (head[offset + packet * size] !== MPEG_TS_SYNC_BYTE) {
                synced = false;
                break;
            }
        }
        if (synced) return true;
    }
    return false;
}

function sniffContentType(
    contentType: string | null | undefined
): PlaybackUrlSourceKind | null {
    const type = contentType?.split(';')[0]?.trim().toLowerCase();
    if (!type) return null;
    if (type.includes('mpegurl')) return PlaybackSourceKind.Hls;
    if (type === 'application/dash+xml') return PlaybackSourceKind.Dash;
    if (type === 'video/mp2t' || type === 'video/mpeg2-ts') {
        return PlaybackSourceKind.MpegTs;
    }
    if (
        type === 'video/mp4' ||
        type === 'video/webm' ||
        type === 'video/x-matroska' ||
        type === 'video/matroska' ||
        type === 'video/quicktime'
    ) {
        return PlaybackSourceKind.Native;
    }
    return null;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
    let text = '';
    for (let index = start; index < end && index < bytes.length; index++) {
        text += String.fromCharCode(bytes[index]);
    }
    return text;
}

/** First printable chunk, past a UTF-8 BOM and leading whitespace. */
function leadingText(head: Uint8Array): string {
    let start = 0;
    if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) start = 3;
    while (start < head.length && /\s/.test(String.fromCharCode(head[start])))
        start++;
    return ascii(head, start, Math.min(head.length, start + 256));
}
