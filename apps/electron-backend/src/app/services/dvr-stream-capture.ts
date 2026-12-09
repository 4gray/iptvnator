import { DVR_ERROR_CODES, type DvrErrorCode } from '@iptvnator/shared/interfaces';
import type { Readable, Writable } from 'node:stream';
import { DvrError, redactDvrErrorMessage } from './dvr-channel-key';
import type {
    DvrOutputExtension,
    ReservedDvrOutput,
} from './dvr-file-reservation';
import { runHlsCaptureLoop } from './dvr-hls-capture';
import {
    fetchDvrBinary,
    fetchDvrText,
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

function isDashResponse(contentType: string, firstChunk?: Buffer): boolean {
    if (contentType.toLowerCase().includes('dash+xml')) return true;
    if (!firstChunk) return false;
    return firstChunk.subarray(0, 256).toString('utf8').trimStart().startsWith('<MPD');
}

async function readStreamText(stream: Readable): Promise<string> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const raw of stream) {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        total += buf.length;
        if (total > MAX_PLAYLIST_BYTES) {
            stream.destroy();
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'Playlist exceeds maximum supported size'
            );
        }
        chunks.push(buf);
    }
    return Buffer.concat(chunks).toString('utf8');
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
        if (isDashResponse(contentType)) {
            response.data?.destroy?.();
            cleanupInitialAttempt();
            throw new DvrError(
                DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                'DASH streams are not supported'
            );
        }

        let initialPlaylistText: string | null = null;
        const initialPlaylistUrl = response.finalUrl;

        if (isHlsHint(response.finalUrl, contentType)) {
            cleanupInitialAttempt();
            initialPlaylistText = await readStreamText(response.data);
        } else {
            const iterator = response.data[Symbol.asyncIterator]();
            const first = await iterator.next();
            if (first.done || !first.value) {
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
            const buf = Buffer.isBuffer(first.value)
                ? first.value
                : Buffer.from(first.value);
            if (isDashResponse(contentType, buf)) {
                response.data.destroy();
                cleanupInitialAttempt();
                throw new DvrError(
                    DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                    'DASH streams are not supported'
                );
            }
            if (buf.subarray(0, 64).toString('utf8').trimStart().startsWith('#EXTM3U')) {
                cleanupInitialAttempt();
                const rest: Buffer[] = [buf];
                for (;;) {
                    const nxt = await iterator.next();
                    if (nxt.done) break;
                    rest.push(
                        Buffer.isBuffer(nxt.value)
                            ? nxt.value
                            : Buffer.from(nxt.value)
                    );
                }
                initialPlaylistText = Buffer.concat(rest).toString('utf8');
            } else {
                return await runTsCaptureLoop({
                    activeUrl,
                    signal: options.signal,
                    inactivityMs,
                    delays,
                    maxAttempts,
                    initialIterator: iterator,
                    initialFirstChunk: buf,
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
            }
        }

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
    } catch (error) {
        cleanupInitialAttempt();
        if (options.signal.aborted) return await finalizeOutcome('completed');
        return await finalizeOutcome(
            bytesWritten > 0 ? 'interrupted' : 'failed',
            error
        );
    }
}
