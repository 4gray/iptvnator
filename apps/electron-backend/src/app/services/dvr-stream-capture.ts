import {
    DVR_ERROR_CODES,
    type ChannelDrm,
    type DvrErrorCode,
} from '@iptvnator/shared/interfaces';
import type { Writable } from 'node:stream';
import { DvrError, redactDvrErrorMessage } from './dvr-channel-key';
import {
    extractSingleClearKeyHex,
    runFfmpegCapture,
} from './dvr-ffmpeg-capture';
import { resolveFfmpegExecutable } from './dvr-ffmpeg-locator';
import type {
    DvrOutputExtension,
    ReservedDvrOutput,
} from './dvr-file-reservation';
import { runHlsCaptureLoop } from './dvr-hls-capture';
import {
    assertSupportedStreamUrl,
    fetchDvrBinary,
    fetchDvrText,
    isDashUrl,
    isFfmpegStreamScheme,
    openDvrStreamRequest,
    sleepAbortable,
} from './dvr-stream-http';
import { alignTsSyncBuffer, runTsCaptureLoop } from './dvr-ts-capture';

export { alignTsSyncBuffer };

const DEFAULT_INACTIVITY_TIMEOUT_MS = 30_000;
const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const DEFAULT_MAX_RECONNECTS = 6;
const MAX_PLAYLIST_BYTES = 5 * 1024 * 1024;

export interface DvrStreamCaptureOptions {
    streamUrl: string;
    fallbackStreamUrl?: string;
    headers?: Record<string, string>;
    ffmpegPath?: string;
    drm?: ChannelDrm;
    signal: AbortSignal;
    reserveOutput: (ext: DvrOutputExtension) => Promise<ReservedDvrOutput>;
    onBytes?: (totalBytes: number) => void;
    inactivityTimeoutMs?: number;
    reconnectDelaysMs?: readonly number[];
    maxReconnectAttempts?: number;
    minPollIntervalMs?: number;
    maxPollIntervalMs?: number;
}

export interface DvrStreamCaptureResult {
    status: 'completed' | 'interrupted' | 'failed';
    filePath: string | null;
    bytesWritten: number;
    errorCode?: DvrErrorCode;
    errorMessage?: string;
}

function isHlsHint(url: string, contentType: string): boolean {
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

function stripLeadingBom(text: string): string {
    return text.replace(/^\uFEFF/, '');
}

function isDashResponse(contentType: string, firstChunk?: Buffer): boolean {
    if (contentType.toLowerCase().includes('dash+xml')) return true;
    if (!firstChunk) return false;
    return stripLeadingBom(firstChunk.subarray(0, 256).toString('utf8'))
        .trimStart()
        .startsWith('<MPD');
}

function hasDashDrmProtection(mpdText: string, drm?: ChannelDrm): boolean {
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

function looksLikeMpegTs(buf: Buffer): boolean {
    if (buf.length === 0) return false;
    const head = stripLeadingBom(buf.subarray(0, 64).toString('utf8')).trimStart();
    if (head.startsWith('<') || head.startsWith('#') || head.startsWith('{')) {
        return false;
    }
    if (buf[0] === 0x47) return true;
    return (
        buf.length >= 188 * 2 &&
        alignTsSyncBuffer(Buffer.alloc(0), buf).aligned.length > 0
    );
}

async function readInitialProbeBuffer(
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

async function drainTextFromProbe(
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

async function writeChunk(stream: Writable, chunk: Buffer): Promise<void> {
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

export async function captureDvrStream(
    options: DvrStreamCaptureOptions
): Promise<DvrStreamCaptureResult> {
    const headers = options.headers ?? {};
    const delays = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS;
    const maxAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECTS;
    const inactivityMs =
        options.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
    const minPollMs = options.minPollIntervalMs ?? 1_000;
    const maxPollMs = options.maxPollIntervalMs ?? 5_000;

    let reserved: ReservedDvrOutput | null = null;
    let bytesWritten = 0;

    const ensureReserved = async (ext: DvrOutputExtension) => {
        if (!reserved) reserved = await options.reserveOutput(ext);
        return reserved;
    };

    const appendBytes = async (chunk: Buffer) => {
        if (!reserved || chunk.length === 0) return;
        await writeChunk(reserved.stream, chunk);
        bytesWritten += chunk.length;
        options.onBytes?.(bytesWritten);
    };

    const finalizeOutcome = async (
        status: 'completed' | 'interrupted' | 'failed',
        error?: unknown
    ): Promise<DvrStreamCaptureResult> => {
        if (reserved) {
            await reserved.close().catch(() => undefined);
            if (bytesWritten === 0) await reserved.unlinkIfEmpty();
        }
        const finalStatus = bytesWritten > 0 ? status : 'failed';
        const errorCode =
            error instanceof DvrError
                ? error.code
                : finalStatus === 'failed' || error
                  ? DVR_ERROR_CODES.STREAM_UNREACHABLE
                  : undefined;
        return {
            status: finalStatus,
            filePath: bytesWritten > 0 ? (reserved?.targetPath ?? null) : null,
            bytesWritten,
            ...(error
                ? { errorCode, errorMessage: redactDvrErrorMessage(error) }
                : {}),
        };
    };

    if (options.drm && !options.drm.supported) {
        return await finalizeOutcome(
            'failed',
            new DvrError(
                DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
                `DRM (${options.drm.licenseType}) is not supported for DVR recording`
            )
        );
    }

    const runFfmpegFallback = async (targetUrl: string) => {
        const executablePath = await resolveFfmpegExecutable({
            customPath: options.ffmpegPath,
        });
        return await runFfmpegCapture({
            executablePath,
            streamUrl: targetUrl,
            headers,
            drm: options.drm,
            signal: options.signal,
            inactivityTimeoutMs: inactivityMs,
            reserveOutput: ensureReserved,
            appendBytes,
            getBytesWritten: () => bytesWritten,
            finalizeOutcome,
        });
    };

    const initialController = new AbortController();
    const onParentAbort = () => initialController.abort();
    options.signal.addEventListener('abort', onParentAbort, { once: true });
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    const armInitialInactivity = () => {
        if (initialTimer !== undefined) clearTimeout(initialTimer);
        initialTimer = setTimeout(() => initialController.abort(), inactivityMs);
    };
    const cleanupInitialAttempt = () => {
        if (initialTimer !== undefined) clearTimeout(initialTimer);
        options.signal.removeEventListener('abort', onParentAbort);
    };

    try {
        assertSupportedStreamUrl(options.streamUrl);
        if (isFfmpegStreamScheme(options.streamUrl)) {
            cleanupInitialAttempt();
            return await runFfmpegFallback(options.streamUrl);
        }

        armInitialInactivity();
        let activeUrl = options.streamUrl;
        let response = await openDvrStreamRequest(
            activeUrl,
            headers,
            inactivityMs,
            initialController.signal
        );

        if (
            response.status >= 400 &&
            options.fallbackStreamUrl &&
            !options.signal.aborted
        ) {
            response.data?.destroy?.();
            activeUrl = options.fallbackStreamUrl;
            if (isFfmpegStreamScheme(activeUrl)) {
                cleanupInitialAttempt();
                assertSupportedStreamUrl(activeUrl);
                return await runFfmpegFallback(activeUrl);
            }
            armInitialInactivity();
            response = await openDvrStreamRequest(
                activeUrl,
                headers,
                inactivityMs,
                initialController.signal
            );
        }

        if (response.status >= 400) {
            response.data?.destroy?.();
            cleanupInitialAttempt();
            throw new DvrError(
                DVR_ERROR_CODES.STREAM_UNREACHABLE,
                `HTTP ${response.status}`
            );
        }

        const contentType = String(response.headers?.['content-type'] ?? '');
        const initialPlaylistUrl = response.finalUrl;
        const iterator = response.data[Symbol.asyncIterator]();
        const firstBuf = await readInitialProbeBuffer(iterator);
        if (!firstBuf) {
            cleanupInitialAttempt();
            return await finalizeOutcome(
                options.signal.aborted ? 'completed' : 'failed',
                options.signal.aborted
                    ? undefined
                    : new DvrError(
                          DVR_ERROR_CODES.STREAM_UNREACHABLE,
                          'Stream ended with no data'
                      )
            );
        }

        const probeText = stripLeadingBom(
            firstBuf.subarray(0, 256).toString('utf8')
        ).trimStart();

        if (isDashResponse(contentType, firstBuf) || isDashUrl(response.finalUrl)) {
            cleanupInitialAttempt();
            const mpdText = await drainTextFromProbe(firstBuf, iterator).finally(
                () => response.data?.destroy?.()
            );
            if (hasDashDrmProtection(mpdText, options.drm)) {
                throw new DvrError(
                    DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
                    'DRM-protected DASH stream is not supported'
                );
            }
            return await runFfmpegFallback(response.finalUrl);
        }

        if (probeText.startsWith('#EXTM3U')) {
            cleanupInitialAttempt();
            const initialPlaylistText = await drainTextFromProbe(firstBuf, iterator);
            return await runHlsCaptureLoop({
                initialPlaylistText,
                initialPlaylistUrl,
                headers,
                signal: options.signal,
                delays,
                maxAttempts,
                minPollMs,
                maxPollMs,
                fetchText: fetchDvrText,
                fetchBinary: fetchDvrBinary,
                sleepAbortable,
                reserveOutput: ensureReserved,
                appendBytes,
                getBytesWritten: () => bytesWritten,
                finalizeOutcome,
            });
        }

        if (isHlsHint(response.finalUrl, contentType) && !looksLikeMpegTs(firstBuf)) {
            response.data?.destroy?.();
            cleanupInitialAttempt();
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'Stream is not a valid M3U8 playlist'
            );
        }

        return await runTsCaptureLoop({
            activeUrl: response.finalUrl,
            signal: options.signal,
            inactivityMs,
            delays,
            maxAttempts,
            initialIterator: iterator,
            initialFirstChunk: firstBuf,
            initialAttemptCleanup: cleanupInitialAttempt,
            initialArmInactivity: armInitialInactivity,
            openStreamRequest: (u, sig) =>
                openDvrStreamRequest(u, headers, inactivityMs, sig),
            sleepAbortable,
            ensureReservedTs: () => ensureReserved('ts'),
            appendBytes,
            getBytesWritten: () => bytesWritten,
            finalizeOutcome,
        });
    } catch (error) {
        cleanupInitialAttempt();
        if (options.signal.aborted) return await finalizeOutcome('completed');
        return await finalizeOutcome(
            bytesWritten > 0 ? 'interrupted' : 'failed',
            error
        );
    }
}
