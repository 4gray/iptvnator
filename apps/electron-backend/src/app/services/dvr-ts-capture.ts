import { DVR_ERROR_CODES } from '@iptvnator/shared/interfaces';
import type { Readable } from 'node:stream';
import type { ValidatedAxiosResponse } from '../util/validated-axios';
import { DvrError } from './dvr-channel-key';
import type { ReservedDvrOutput } from './dvr-file-reservation';

const RECONNECT_RESET_BYTES = 64 * 1024;
const RECONNECT_RESET_HEALTHY_MS = 30_000;

export function alignTsSyncBuffer(
    pending: Buffer,
    chunk: Buffer
): { aligned: Buffer | null; carry: Buffer } {
    const combined =
        pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
    for (let i = 0; i < combined.length; i += 1) {
        if (combined[i] !== 0x47) {
            continue;
        }
        if (i + 188 < combined.length) {
            if (combined[i + 188] === 0x47) {
                return {
                    aligned: combined.subarray(i),
                    carry: Buffer.alloc(0),
                };
            }
            continue;
        }
        return { aligned: null, carry: combined.subarray(i) };
    }
    return { aligned: null, carry: Buffer.alloc(0) };
}

export interface TsCaptureContext {
    activeUrl: string;
    signal: AbortSignal;
    inactivityMs: number;
    delays: readonly number[];
    maxAttempts: number;
    initialIterator: AsyncIterator<unknown>;
    initialFirstChunk: Buffer;
    initialAttemptCleanup: () => void;
    initialArmInactivity: () => void;
    openStreamRequest: (
        url: string,
        signal: AbortSignal
    ) => Promise<ValidatedAxiosResponse<Readable>>;
    sleepAbortable: (ms: number, signal: AbortSignal) => Promise<void>;
    ensureReservedTs: () => Promise<ReservedDvrOutput>;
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

export async function runTsCaptureLoop(ctx: TsCaptureContext) {
    let consecutiveAttempts = 0;
    const initialStartMs = Date.now();
    let initialAttemptBytes = 0;

    try {
        await ctx.ensureReservedTs();
        ctx.initialArmInactivity();
        await ctx.appendBytes(ctx.initialFirstChunk);
        initialAttemptBytes += ctx.initialFirstChunk.length;
        for (;;) {
            const nxt = await ctx.initialIterator.next();
            if (nxt.done) break;
            ctx.initialArmInactivity();
            const chunkBuf = Buffer.isBuffer(nxt.value)
                ? nxt.value
                : Buffer.from(nxt.value);
            await ctx.appendBytes(chunkBuf);
            initialAttemptBytes += chunkBuf.length;
        }
    } catch (err) {
        if (
            err instanceof DvrError &&
            (err.code === DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT ||
                err.code === DVR_ERROR_CODES.WRITE_FAILED)
        ) {
            throw err;
        }
        if (
            initialAttemptBytes >= RECONNECT_RESET_BYTES ||
            Date.now() - initialStartMs >= RECONNECT_RESET_HEALTHY_MS
        ) {
            consecutiveAttempts = 0;
        }
    } finally {
        ctx.initialAttemptCleanup();
    }

    if (ctx.signal.aborted) {
        return await ctx.finalizeOutcome('completed');
    }

    while (!ctx.signal.aborted) {
        consecutiveAttempts += 1;
        if (consecutiveAttempts > ctx.maxAttempts) {
            return await ctx.finalizeOutcome(
                ctx.getBytesWritten() > 0 ? 'interrupted' : 'failed',
                new DvrError(
                    DVR_ERROR_CODES.STREAM_UNREACHABLE,
                    'TS reconnect budget exhausted'
                )
            );
        }
        const delay =
            ctx.delays[Math.min(consecutiveAttempts - 1, ctx.delays.length - 1)] ??
            1_000;
        await ctx.sleepAbortable(delay, ctx.signal);
        if (ctx.signal.aborted) {
            return await ctx.finalizeOutcome('completed');
        }

        const attemptController = new AbortController();
        const onParentAbort = () => attemptController.abort();
        ctx.signal.addEventListener('abort', onParentAbort, { once: true });
        let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
        const armInactivity = () => {
            if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
            inactivityTimer = setTimeout(
                () => attemptController.abort(),
                ctx.inactivityMs
            );
        };

        try {
            armInactivity();
            const reconnectRes = await ctx.openStreamRequest(
                ctx.activeUrl,
                attemptController.signal
            );
            if (reconnectRes.status >= 400) {
                reconnectRes.data?.destroy?.();
                continue;
            }
            await ctx.ensureReservedTs();
            const attemptStartMs = Date.now();
            let attemptBytes = 0;
            let carry: Buffer = Buffer.alloc(0);
            let aligned = ctx.getBytesWritten() === 0;

            for await (const raw of reconnectRes.data) {
                armInactivity();
                const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
                let toWrite: Buffer | null = buf;
                if (!aligned) {
                    const res = alignTsSyncBuffer(carry, buf);
                    carry = res.carry;
                    toWrite = res.aligned;
                    if (toWrite) {
                        aligned = true;
                    }
                }
                if (toWrite && toWrite.length > 0) {
                    await ctx.appendBytes(toWrite);
                    attemptBytes += toWrite.length;
                    if (
                        attemptBytes >= RECONNECT_RESET_BYTES ||
                        Date.now() - attemptStartMs >=
                            RECONNECT_RESET_HEALTHY_MS
                    ) {
                        consecutiveAttempts = 0;
                    }
                }
            }
            if (!aligned && carry.length > 0 && carry[0] === 0x47) {
                await ctx.appendBytes(carry);
            }
        } catch (err) {
            if (
                err instanceof DvrError &&
                (err.code === DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT ||
                    err.code === DVR_ERROR_CODES.WRITE_FAILED)
            ) {
                throw err;
            }
        } finally {
            if (inactivityTimer !== undefined) clearTimeout(inactivityTimer);
            ctx.signal.removeEventListener('abort', onParentAbort);
        }
    }

    return await ctx.finalizeOutcome('completed');
}
