import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { createDecipheriv } from 'node:crypto';
import { DvrError } from './dvr-channel-key';
import type { ReservedDvrOutput } from './dvr-file-reservation';
import {
    parseHlsPlaylist,
    selectBestHlsVariant,
    sequenceToIvBuffer,
    type HlsByteRange,
    type HlsMediaPlaylist,
} from './dvr-hls-parser';

const MAX_SEEN_SEGMENTS = 2_048;

export interface HlsCaptureContext {
    initialPlaylistText: string;
    initialPlaylistUrl: string;
    headers: Record<string, string>;
    signal: AbortSignal;
    delays: readonly number[];
    maxAttempts: number;
    minPollMs: number;
    maxPollMs: number;
    fetchText: (
        url: string,
        headers: Record<string, string>,
        signal: AbortSignal
    ) => Promise<{ text: string; finalUrl: string }>;
    fetchBinary: (
        url: string,
        headers: Record<string, string>,
        signal: AbortSignal,
        byteRange?: HlsByteRange
    ) => Promise<Buffer>;
    sleepAbortable: (ms: number, signal: AbortSignal) => Promise<void>;
    reserveOutput: (ext: 'ts' | 'mp4') => Promise<ReservedDvrOutput>;
    appendBytes: (chunk: Buffer) => Promise<void>;
    getBytesWritten: () => number;
    finalizeOutcome: (
        status: 'completed' | 'interrupted' | 'failed',
        error?: unknown
    ) => Promise<{
        status: 'completed' | 'interrupted' | 'failed';
        filePath: string | null;
        bytesWritten: number;
        errorCode?: (typeof DVR_ERROR_CODES)[keyof typeof DVR_ERROR_CODES];
        errorMessage?: string;
    }>;
}

function addBoundedSeen(seen: Set<string>, key: string): void {
    if (seen.size >= MAX_SEEN_SEGMENTS) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) {
            seen.delete(oldest);
        }
    }
    seen.add(key);
}

async function resolveInitialMediaPlaylist(
    ctx: HlsCaptureContext
): Promise<{ mediaUrl: string; media: HlsMediaPlaylist }> {
    let mediaUrl = ctx.initialPlaylistUrl;
    let playlistText = ctx.initialPlaylistText;

    for (let depth = 0; depth < 3; depth += 1) {
        const parsed = parseHlsPlaylist(playlistText, mediaUrl);
        if (parsed.kind === 'media') {
            return { mediaUrl, media: parsed };
        }
        const variant = selectBestHlsVariant(parsed.variants);
        if (!variant) {
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'HLS master playlist contains no variants'
            );
        }
        const next = await ctx.fetchText(variant.uri, ctx.headers, ctx.signal);
        mediaUrl = next.finalUrl;
        playlistText = next.text;
    }

    throw new DvrError(
        DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
        'Nested HLS master depth exceeded'
    );
}

async function refreshMediaPlaylist(
    ctx: HlsCaptureContext,
    mediaUrl: string
): Promise<{ mediaUrl: string; media: HlsMediaPlaylist }> {
    const fetched = await ctx.fetchText(mediaUrl, ctx.headers, ctx.signal);
    const parsed = parseHlsPlaylist(fetched.text, fetched.finalUrl);
    if (parsed.kind !== 'media') {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Unexpected master playlist during live poll'
        );
    }
    return { mediaUrl: fetched.finalUrl, media: parsed };
}

async function fetchAes128Key(
    ctx: HlsCaptureContext,
    keyCache: Map<string, Buffer>,
    keyUri: string
): Promise<Buffer> {
    const cached = keyCache.get(keyUri);
    if (cached) return cached;
    const keyBytes = await ctx.fetchBinary(keyUri, ctx.headers, ctx.signal);
    if (keyBytes.length !== 16) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid AES-128 key length'
        );
    }
    keyCache.set(keyUri, keyBytes);
    return keyBytes;
}

async function captureHlsSegment(
    ctx: HlsCaptureContext,
    seg: HlsMediaPlaylist['segments'][number],
    seenMaps: Set<string>,
    keyCache: Map<string, Buffer>
): Promise<void> {
    if (seg.map && !seenMaps.has(seg.map.uri)) {
        const initBytes = await ctx.fetchBinary(
            seg.map.uri,
            ctx.headers,
            ctx.signal,
            seg.map.byteRange
        );
        await ctx.appendBytes(initBytes);
        seenMaps.add(seg.map.uri);
    }
    let rawSeg = await ctx.fetchBinary(
        seg.uri,
        ctx.headers,
        ctx.signal,
        seg.byteRange
    );
    if (seg.key?.method === 'AES-128') {
        const keyBytes = await fetchAes128Key(ctx, keyCache, seg.key.uri);
        const iv = seg.key.iv ?? sequenceToIvBuffer(seg.sequence);
        const decipher = createDecipheriv('aes-128-cbc', keyBytes, iv);
        rawSeg = Buffer.concat([decipher.update(rawSeg), decipher.final()]);
    }
    await ctx.appendBytes(rawSeg);
}

function isFatalHlsCaptureError(err: unknown): boolean {
    return (
        err instanceof DvrError &&
        (err.code === DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT ||
            err.code === DVR_ERROR_CODES.WRITE_FAILED)
    );
}

export async function runHlsCaptureLoop(ctx: HlsCaptureContext) {
    let { mediaUrl, media } = await resolveInitialMediaPlaylist(ctx);
    const usesFmp4 = media.segments.some((seg) => Boolean(seg.map?.uri));
    await ctx.reserveOutput(usesFmp4 ? 'mp4' : 'ts');

    const seen = new Set<string>();
    const seenMaps = new Set<string>();
    const keyCache = new Map<string, Buffer>();
    let failures = 0;
    let useCachedInitial = true;

    while (!ctx.signal.aborted) {
        let wroteInRound = false;
        try {
            if (!useCachedInitial) {
                const refreshed = await refreshMediaPlaylist(ctx, mediaUrl);
                mediaUrl = refreshed.mediaUrl;
                media = refreshed.media;
            }
            useCachedInitial = false;

            for (const seg of media.segments) {
                if (ctx.signal.aborted) break;
                const dedupKey = `${seg.sequence}:${seg.uri}`;
                if (seen.has(dedupKey)) continue;
                await captureHlsSegment(ctx, seg, seenMaps, keyCache);
                addBoundedSeen(seen, dedupKey);
                wroteInRound = true;
                failures = 0;
            }

            if (media.ended || !wroteInRound && media.ended) {
                return await ctx.finalizeOutcome('completed');
            }
        } catch (err) {
            if (ctx.signal.aborted) {
                return await ctx.finalizeOutcome('completed');
            }
            if (isFatalHlsCaptureError(err)) throw err;
            failures += 1;
            if (failures >= ctx.maxAttempts) {
                return await ctx.finalizeOutcome(
                    ctx.getBytesWritten() > 0 ? 'interrupted' : 'failed',
                    err
                );
            }
            const delay =
                ctx.delays[Math.min(failures - 1, ctx.delays.length - 1)] ?? 1_000;
            await ctx.sleepAbortable(delay, ctx.signal);
            continue;
        }

        const pollDelay = Math.min(
            ctx.maxPollMs,
            Math.max(ctx.minPollMs, media.targetDuration * 500)
        );
        await ctx.sleepAbortable(pollDelay, ctx.signal);
    }

    return await ctx.finalizeOutcome('completed');
}
