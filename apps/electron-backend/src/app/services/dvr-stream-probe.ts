import { DVR_ERROR_CODES, type ChannelDrm } from '@iptvnator/shared/interfaces';
import type { Writable } from 'node:stream';
import { DvrError } from './dvr-channel-key';
import { extractSingleClearKeyHex } from './dvr-ffmpeg-capture';
import { alignTsSyncBuffer } from './dvr-ts-capture';

const MAX_PLAYLIST_BYTES = 5 * 1024 * 1024;

export function stripLeadingBom(text: string): string {
    return text.replace(/^\uFEFF/, '');
}

export function isHlsHint(url: string, contentType: string): boolean {
    if (contentType.toLowerCase().includes('mpegurl')) return true;
    try {
        const parsed = new URL(url);
        if (/\.m3u8$/i.test(parsed.pathname)) return true;
        for (const value of parsed.searchParams.values()) {
            if (/^m3u8$/i.test(value)) return true;
        }
    } catch {
        return false;
    }
    return false;
}

export function isDashResponse(contentType: string, firstChunk?: Buffer): boolean {
    if (contentType.toLowerCase().includes('dash+xml')) return true;
    if (!firstChunk) return false;
    return stripLeadingBom(firstChunk.subarray(0, 256).toString('utf8'))
        .trimStart()
        .startsWith('<MPD');
}

export function hasDashDrmProtection(
    mpdText: string,
    drm?: ChannelDrm
): boolean {
    if (!/<ContentProtection\b/i.test(mpdText)) return false;
    return extractSingleClearKeyHex(drm) === null;
}

function toBuffer(value: unknown): Buffer {
    if (Buffer.isBuffer(value)) return value;
    if (typeof value === 'string') return Buffer.from(value, 'utf8');
    if (ArrayBuffer.isView(value)) {
        return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
    return Buffer.from(value as ArrayBuffer);
}

export function looksLikeMpegTs(buf: Buffer): boolean {
    if (buf.length === 0) return false;
    const head = stripLeadingBom(buf.subarray(0, 64).toString('utf8')).trimStart();
    if (head.startsWith('<') || head.startsWith('#') || head.startsWith('{')) {
        return false;
    }
    if (buf[0] === 0x47) return true;
    return (
        buf.length >= 188 * 2 &&
        alignTsSyncBuffer(Buffer.alloc(0), buf).aligned !== null
    );
}

export async function readInitialProbeBuffer(
    iterator: AsyncIterator<unknown>
): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < 64) {
        const next = await iterator.next();
        if (next.done || !next.value) break;
        const buf = toBuffer(next.value);
        if (buf.length === 0) continue;
        chunks.push(buf);
        total += buf.length;
    }
    return chunks.length > 0 ? Buffer.concat(chunks) : null;
}

export async function drainTextFromProbe(
    firstBuf: Buffer,
    iterator: AsyncIterator<unknown>
): Promise<string> {
    const chunks: Buffer[] = [firstBuf];
    let total = firstBuf.length;
    for (;;) {
        const nxt = await iterator.next();
        if (nxt.done) break;
        const buf = toBuffer(nxt.value);
        total += buf.length;
        if (total > MAX_PLAYLIST_BYTES) {
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'Manifest exceeds maximum supported size'
            );
        }
        chunks.push(buf);
    }
    return stripLeadingBom(Buffer.concat(chunks).toString('utf8'));
}

export async function writeStreamChunk(
    stream: Writable,
    chunk: Buffer
): Promise<void> {
    if (chunk.length === 0) return;
    await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
            stream.off('drain', onDrain);
            reject(new DvrError(DVR_ERROR_CODES.WRITE_FAILED, err.message));
        };
        const onDrain = () => {
            stream.off('error', onError);
            resolve();
        };
        stream.once('error', onError);
        if (stream.write(chunk)) {
            stream.off('error', onError);
            resolve();
        } else {
            stream.once('drain', onDrain);
        }
    });
}
