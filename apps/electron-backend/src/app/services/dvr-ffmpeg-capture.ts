import { DVR_ERROR_CODES, type ChannelDrm, type DvrErrorCode } from '@iptvnator/shared/interfaces';
import { spawn, type ChildProcess } from 'node:child_process';
import { DvrError, redactDvrErrorMessage } from './dvr-channel-key';
import type { DvrOutputExtension, ReservedDvrOutput } from './dvr-file-reservation';

const DEFAULT_INACTIVITY_MS = 30_000;
const DEFAULT_GRACE_STOP_MS = 1_500;
const MAX_STDERR_BYTES = 8_192;

export type SpawnProcessFn = typeof spawn;

export interface FfmpegCaptureOptions {
    executablePath: string;
    streamUrl: string;
    headers?: Record<string, string>;
    drm?: ChannelDrm;
    signal: AbortSignal;
    inactivityTimeoutMs?: number;
    terminateGraceMs?: number;
    reserveOutput: (ext: DvrOutputExtension) => Promise<ReservedDvrOutput>;
    appendBytes: (chunk: Buffer) => Promise<void>;
    getBytesWritten: () => number;
    finalizeOutcome: (
        status: 'completed' | 'interrupted' | 'failed',
        error?: unknown
    ) => Promise<{
        status: 'completed' | 'interrupted' | 'failed';
        filePath: string | null;
        bytesWritten: number;
        errorCode?: DvrErrorCode;
        errorMessage?: string;
    }>;
    spawnFn?: SpawnProcessFn;
}

function sanitizeHeaderValue(value: string): string {
    return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function extractSingleClearKeyHex(drm?: ChannelDrm): string | null {
    if (!drm?.supported || drm.licenseType !== 'clearkey' || !drm.clearKeys) {
        return null;
    }
    const hexKeys = new Set<string>();
    for (const rawKey of Object.values(drm.clearKeys)) {
        const clean = rawKey?.trim().toLowerCase();
        if (clean && /^[0-9a-f]{32}$/.test(clean)) {
            hexKeys.add(clean);
        }
    }
    return hexKeys.size === 1 ? [...hexKeys][0] : null;
}

export function buildFfmpegArgs(options: {
    streamUrl: string;
    headers?: Record<string, string>;
    drm?: ChannelDrm;
}): string[] {
    if (/[\r\n\0]/.test(options.streamUrl)) {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid stream URL'
        );
    }

    let parsed: URL;
    try {
        parsed = new URL(options.streamUrl);
    } catch {
        throw new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            'Invalid stream URL'
        );
    }

    const args: string[] = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-protocol_whitelist',
        'http,https,tcp,tls,crypto,rtsp,rtsps,rtmp,rtmps',
    ];

    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        args.push('-rw_timeout', '30000000');
        const entries = Object.entries(options.headers ?? {});
        const headerLines: string[] = [];
        for (const [rawName, rawValue] of entries) {
            const name = sanitizeHeaderValue(rawName);
            const value = sanitizeHeaderValue(rawValue);
            if (!name || !value) continue;
            if (name.toLowerCase() === 'user-agent') {
                args.push('-user_agent', value);
            } else {
                headerLines.push(`${name}: ${value}`);
            }
        }
        if (headerLines.length > 0) {
            args.push('-headers', `${headerLines.join('\r\n')}\r\n`);
        }
        const clearKeyHex = extractSingleClearKeyHex(options.drm);
        if (clearKeyHex) {
            args.push('-cenc_decryption_key', clearKeyHex);
        }
    } else if (parsed.protocol === 'rtsp:' || parsed.protocol === 'rtsps:') {
        args.push('-rtsp_transport', 'tcp');
    }

    args.push(
        '-i',
        options.streamUrl,
        '-c',
        'copy',
        '-map',
        '0:v?',
        '-map',
        '0:a?',
        '-fflags',
        '+genpts',
        '-avoid_negative_ts',
        'make_zero',
        '-f',
        'mpegts',
        'pipe:1'
    );
    return args;
}

export function classifyFfmpegError(
    stderrText: string,
    exitCode: number | null,
    spawnError?: unknown
): DvrError {
    if (
        spawnError &&
        typeof spawnError === 'object' &&
        'code' in spawnError &&
        (spawnError as { code?: string }).code === 'ENOENT'
    ) {
        return new DvrError(
            DVR_ERROR_CODES.FFMPEG_REQUIRED,
            'FFmpeg executable was not found'
        );
    }

    const lower = stderrText.toLowerCase();
    if (
        /\b(?:cenc|widevine|playready|fairplay|drm|encrypted|decryption)\b/.test(
            lower
        )
    ) {
        return new DvrError(
            DVR_ERROR_CODES.DRM_NOT_SUPPORTED,
            'DRM-protected stream cannot be recorded'
        );
    }

    const scrubbed = stderrText
        .trim()
        .replace(/(?:https?|rtmps?|rtsps?):\/\/[^\s'"<>]+/gi, '[redacted-url]');
    const redactedSummary = redactDvrErrorMessage(
        scrubbed || `FFmpeg exited with status ${exitCode ?? 'unknown'}`
    );

    if (
        /invalid data found|could not find codec|protocol not found|unsupported/.test(
            lower
        )
    ) {
        return new DvrError(
            DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
            redactedSummary
        );
    }

    return new DvrError(DVR_ERROR_CODES.STREAM_UNREACHABLE, redactedSummary);
}

function stopFfmpegChild(child: ChildProcess, graceMs: number): () => void {
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    try {
        if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
            child.stdin.write('q\n');
            child.stdin.end();
        }
    } catch {
        // Fallback to signals below.
    }

    const termTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGTERM');
            killTimer = setTimeout(() => {
                if (child.exitCode === null && child.signalCode === null) {
                    child.kill('SIGKILL');
                }
            }, 1_000);
            killTimer.unref?.();
        }
    }, graceMs);
    termTimer.unref?.();

    return () => {
        if (termTimer !== undefined) clearTimeout(termTimer);
        if (killTimer !== undefined) clearTimeout(killTimer);
    };
}

export async function runFfmpegCapture(options: FfmpegCaptureOptions) {
    const args = buildFfmpegArgs({
        streamUrl: options.streamUrl,
        headers: options.headers,
        drm: options.drm,
    });

    if (options.signal.aborted) {
        return await options.finalizeOutcome('failed');
    }

    const spawnFn = options.spawnFn ?? spawn;
    const inactivityMs = options.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_MS;
    const graceMs = options.terminateGraceMs ?? DEFAULT_GRACE_STOP_MS;
    const child = spawnFn(options.executablePath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
    });

    child.stdin?.on('error', () => undefined);

    let stderrChunks: Buffer[] = [];
    let stderrBytes = 0;
    child.stderr?.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (stderrBytes >= MAX_STDERR_BYTES) return;
        const remaining = MAX_STDERR_BYTES - stderrBytes;
        stderrChunks.push(buf.subarray(0, remaining));
        stderrBytes += Math.min(buf.length, remaining);
    });

    let stopRequested = false;
    let timedOut = false;
    let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
    let cleanupStopTimers: (() => void) | undefined;

    const triggerStop = () => {
        if (!cleanupStopTimers) {
            cleanupStopTimers = stopFfmpegChild(child, graceMs);
        }
    };

    const resetInactivity = () => {
        if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(() => {
            timedOut = true;
            triggerStop();
        }, inactivityMs);
        inactivityTimer.unref?.();
    };

    const onAbort = () => {
        stopRequested = true;
        triggerStop();
    };

    options.signal.addEventListener('abort', onAbort, { once: true });
    resetInactivity();

    let spawnError: unknown = null;
    let exitResult: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    const closePromise = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
    }>((resolve) => {
        child.once('error', (err) => {
            spawnError = err;
            resolve({ code: null, signal: null });
        });
        child.once('close', (code, signal) => {
            resolve({ code, signal });
        });
    });

    let writeError: unknown = null;
    let writeChain = Promise.resolve();
    const stdout = child.stdout;
    if (stdout) {
        stdout.on('data', (raw: Buffer | string) => {
            const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
            if (buf.length === 0 || stopRequested) return;
            resetInactivity();
            stdout.pause();
            writeChain = writeChain
                .then(async () => {
                    await options.reserveOutput('ts');
                    await options.appendBytes(buf);
                })
                .catch((err) => {
                    if (!writeError) writeError = err;
                    triggerStop();
                })
                .finally(() => {
                    if (!stdout.destroyed) stdout.resume();
                });
        });
    }

    try {
        exitResult = await closePromise;
        await writeChain;
    } finally {
        if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
        cleanupStopTimers?.();
        options.signal.removeEventListener('abort', onAbort);
    }

    const bytesWritten = options.getBytesWritten();
    const stderrText = Buffer.concat(stderrChunks).toString('utf8');
    stderrChunks = [];

    if (writeError) {
        return await options.finalizeOutcome(
            bytesWritten > 0 ? 'interrupted' : 'failed',
            writeError
        );
    }

    if (timedOut) {
        return await options.finalizeOutcome(
            bytesWritten > 0 ? 'interrupted' : 'failed',
            new DvrError(
                DVR_ERROR_CODES.STREAM_UNREACHABLE,
                'FFmpeg stream inactivity timeout'
            )
        );
    }

    if (stopRequested) {
        return await options.finalizeOutcome(
            bytesWritten > 0 ? 'completed' : 'failed'
        );
    }

    if (spawnError || (exitResult && exitResult.code !== 0)) {
        const classified = classifyFfmpegError(
            stderrText,
            exitResult?.code ?? null,
            spawnError
        );
        return await options.finalizeOutcome(
            bytesWritten > 0 ? 'interrupted' : 'failed',
            classified
        );
    }

    return await options.finalizeOutcome(
        bytesWritten > 0 ? 'completed' : 'failed'
    );
}
