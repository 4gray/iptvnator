import {
    DVR_ERROR_CODES,
    type ChannelDrm,
    type DvrErrorCode,
} from '@iptvnator/shared/interfaces';
import { DvrError, redactDvrErrorMessage } from './dvr-channel-key';
import { runFfmpegCapture } from './dvr-ffmpeg-capture';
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
import {
    drainTextFromProbe,
    hasDashDrmProtection,
    isDashResponse,
    isHlsHint,
    looksLikeMpegTs,
    readInitialProbeBuffer,
    stripLeadingBom,
    writeStreamChunk,
} from './dvr-stream-probe';
import { alignTsSyncBuffer, runTsCaptureLoop } from './dvr-ts-capture';

export { alignTsSyncBuffer };

const DEFAULT_INACTIVITY_TIMEOUT_MS = 30_000;
const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const DEFAULT_MAX_RECONNECTS = 6;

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

interface CaptureState {
    headers: Record<string, string>;
    delays: readonly number[];
    maxAttempts: number;
    inactivityMs: number;
    minPollMs: number;
    maxPollMs: number;
    ensureReserved: (ext: DvrOutputExtension) => Promise<ReservedDvrOutput>;
    appendBytes: (chunk: Buffer) => Promise<void>;
    getBytesWritten: () => number;
    finalizeOutcome: (
        status: 'completed' | 'interrupted' | 'failed',
        error?: unknown
    ) => Promise<DvrStreamCaptureResult>;
    runFfmpegFallback: (targetUrl: string) => Promise<DvrStreamCaptureResult>;
}

function createCaptureState(options: DvrStreamCaptureOptions): CaptureState {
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
        await writeStreamChunk(reserved.stream, chunk);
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

    return {
        headers,
        delays,
        maxAttempts,
        inactivityMs,
        minPollMs,
        maxPollMs,
        ensureReserved,
        appendBytes,
        getBytesWritten: () => bytesWritten,
        finalizeOutcome,
        runFfmpegFallback,
    };
}

async function openInitialStreamWithFallback(
    options: DvrStreamCaptureOptions,
    state: CaptureState,
    signal: AbortSignal,
    armInactivity: () => void,
    cleanupInitialAttempt: () => void
) {
    armInactivity();
    let response = await openDvrStreamRequest(
        options.streamUrl,
        state.headers,
        state.inactivityMs,
        signal
    );

    if (
        response.status >= 400 &&
        options.fallbackStreamUrl &&
        !options.signal.aborted
    ) {
        response.data?.destroy?.();
        const fallbackUrl = options.fallbackStreamUrl;
        if (isFfmpegStreamScheme(fallbackUrl)) {
            cleanupInitialAttempt();
            assertSupportedStreamUrl(fallbackUrl);
            return { ffmpegResult: await state.runFfmpegFallback(fallbackUrl) };
        }
        armInactivity();
        response = await openDvrStreamRequest(
            fallbackUrl,
            state.headers,
            state.inactivityMs,
            signal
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
    return { response };
}

async function captureProbedStream(
    options: DvrStreamCaptureOptions,
    state: CaptureState,
    response: Awaited<ReturnType<typeof openDvrStreamRequest>>,
    armInitialInactivity: () => void,
    cleanupInitialAttempt: () => void
): Promise<DvrStreamCaptureResult> {
    const contentType = String(response.headers?.['content-type'] ?? '');
    const initialPlaylistUrl = response.finalUrl;
    const iterator = response.data[Symbol.asyncIterator]();
    const firstBuf = await readInitialProbeBuffer(iterator);
    if (!firstBuf) {
        cleanupInitialAttempt();
        return await state.finalizeOutcome(
            options.signal.aborted ? 'completed' : 'failed',
            options.signal.aborted
                ? undefined
                : new DvrError(
                      DVR_ERROR_CODES.STREAM_UNREACHABLE,
                      'Stream ended with no data'
                  )
        );
    }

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
        return await state.runFfmpegFallback(response.finalUrl);
    }

    const probeText = stripLeadingBom(
        firstBuf.subarray(0, 256).toString('utf8')
    ).trimStart();
    if (probeText.startsWith('#EXTM3U')) {
        cleanupInitialAttempt();
        const initialPlaylistText = await drainTextFromProbe(firstBuf, iterator);
        return await runHlsCaptureLoop({
            initialPlaylistText,
            initialPlaylistUrl,
            headers: state.headers,
            signal: options.signal,
            delays: state.delays,
            maxAttempts: state.maxAttempts,
            minPollMs: state.minPollMs,
            maxPollMs: state.maxPollMs,
            fetchText: fetchDvrText,
            fetchBinary: fetchDvrBinary,
            sleepAbortable,
            reserveOutput: state.ensureReserved,
            appendBytes: state.appendBytes,
            getBytesWritten: state.getBytesWritten,
            finalizeOutcome: state.finalizeOutcome,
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
        inactivityMs: state.inactivityMs,
        delays: state.delays,
        maxAttempts: state.maxAttempts,
        initialIterator: iterator,
        initialFirstChunk: firstBuf,
        initialAttemptCleanup: cleanupInitialAttempt,
        initialArmInactivity: armInitialInactivity,
        openStreamRequest: (u, sig) =>
            openDvrStreamRequest(u, state.headers, state.inactivityMs, sig),
        sleepAbortable,
        ensureReservedTs: () => state.ensureReserved('ts'),
        appendBytes: state.appendBytes,
        getBytesWritten: state.getBytesWritten,
        finalizeOutcome: state.finalizeOutcome,
    });
}

export async function captureDvrStream(
    options: DvrStreamCaptureOptions
): Promise<DvrStreamCaptureResult> {
    const state = createCaptureState(options);
    if (options.drm && !options.drm.supported) {
        return await state.finalizeOutcome(
            'failed',
            new DvrError(
                DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
                `DRM (${options.drm.licenseType}) is not supported for DVR recording`
            )
        );
    }

    const initialController = new AbortController();
    const onParentAbort = () => initialController.abort();
    options.signal.addEventListener('abort', onParentAbort, { once: true });
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    const armInitialInactivity = () => {
        if (initialTimer !== undefined) clearTimeout(initialTimer);
        initialTimer = setTimeout(
            () => initialController.abort(),
            state.inactivityMs
        );
    };
    const cleanupInitialAttempt = () => {
        if (initialTimer !== undefined) clearTimeout(initialTimer);
        options.signal.removeEventListener('abort', onParentAbort);
    };

    try {
        assertSupportedStreamUrl(options.streamUrl);
        if (isFfmpegStreamScheme(options.streamUrl)) {
            cleanupInitialAttempt();
            return await state.runFfmpegFallback(options.streamUrl);
        }
        const initial = await openInitialStreamWithFallback(
            options,
            state,
            initialController.signal,
            armInitialInactivity,
            cleanupInitialAttempt
        );
        if (initial.ffmpegResult) return initial.ffmpegResult;
        return await captureProbedStream(
            options,
            state,
            initial.response,
            armInitialInactivity,
            cleanupInitialAttempt
        );
    } catch (error) {
        cleanupInitialAttempt();
        if (options.signal.aborted) return await state.finalizeOutcome('completed');
        return await state.finalizeOutcome(
            state.getBytesWritten() > 0 ? 'interrupted' : 'failed',
            error
        );
    }
}
