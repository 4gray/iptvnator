/**
 * Stream reachability probe.
 *
 * A cheap "is this URL alive" check that runs in the main process because the
 * renderer cannot do it: a browser request to an arbitrary IPTV host is
 * CORS-blocked, and `no-cors` yields an opaque response where 200, 403 and 404
 * are indistinguishable. Electron does not escape this either — `webSecurity`
 * stays on — so the honest answer has to come from Node.
 *
 * Originally inline in `xtream.events.ts` for catchup URL checks; extracted so
 * VOD multi-source can reuse it, and so that file stays inside its line budget.
 */

import axios, { AxiosRequestConfig } from 'axios';
import { ipcMain } from 'electron';
import {
    isConnectionLimitProxyStatus,
    PROXY_STATUS_HEADER,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces';
import { UnsafeUrlError } from './url-safety';
import { requestWithValidatedRedirects } from '../util/validated-axios';

const PROBE_TIMEOUT_MS = 10000;

export interface StreamProbePayload {
    url: string;
    method?: 'GET' | 'HEAD';
    /**
     * The headers the playlist would actually play this stream with.
     *
     * A panel that requires its configured User-Agent, Referer or Origin
     * answers 401/403 to a request without them — and reporting that as a
     * dead source would be a lie about a stream that plays fine. Probing the
     * way playback requests is the only honest check.
     */
    userAgent?: string | null;
    referer?: string | null;
    origin?: string | null;
}

export interface StreamProbeResponse {
    /**
     * The HTTP status, or 0 when no response was obtained at all.
     *
     * 0 is NOT "offline" — it also covers a timeout and a URL rejected by the
     * redirect-safety policy. Callers must render it as "could not check",
     * never as a dead source.
     */
    status: number;
    url: string;
    /** Round-trip time; present whenever the request completed either way. */
    latencyMs?: number;
    error?: string;
}

export async function runStreamProbe(
    payload: StreamProbePayload
): Promise<StreamProbeResponse> {
    const method = payload.method ?? 'HEAD';
    const config: AxiosRequestConfig = {
        method,
        url: payload.url,
        headers: {
            // The playlist's own User-Agent wins when it has one: the default
            // below is a guess that merely gets past most WAFs, while that
            // one is what the server was configured to expect.
            'User-Agent': payload.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
            ...(payload.referer?.trim()
                ? { Referer: payload.referer.trim() }
                : {}),
            ...(payload.origin?.trim()
                ? { Origin: payload.origin.trim() }
                : {}),
            // Some servers reject a bare HEAD but answer a tiny ranged GET.
            ...(method === 'GET' ? { Range: 'bytes=0-4095' } : {}),
        },
        timeout: PROBE_TIMEOUT_MS,
        responseType: method === 'GET' ? 'stream' : undefined,
        validateStatus: () => true,
    };

    // Monotonic: a wall-clock change mid-probe must not yield a negative latency.
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);

    try {
        const response = await requestWithValidatedRedirects(
            payload.url,
            config,
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
            }
        );
        // A ranged GET opens a stream we never read — release it immediately.
        const responseBody = response.data as
            { destroy?: () => void } | undefined;
        responseBody?.destroy?.();
        return {
            status: response.status,
            url: response.config?.url ?? payload.url,
            latencyMs: elapsed(),
        };
    } catch (error) {
        // A refusal still answers the question "is anything there".
        if (axios.isAxiosError(error) && error.response) {
            return {
                status: error.response.status,
                url: payload.url,
                latencyMs: elapsed(),
            };
        }

        if (error instanceof UnsafeUrlError) {
            return {
                status: 0,
                url: payload.url,
                error: error.message,
            };
        }

        return {
            status: 0,
            url: payload.url,
        };
    }
}

/** Bytes read for `STREAM_SNIFF_URL`; mirrors `PLAYBACK_SNIFF_BYTES`. */
const SNIFF_BYTES = 1024;
const SNIFF_TIMEOUT_MS = 6000;

export interface StreamSniffResponse {
    /** HTTP status of the final hop, or 0 when none was obtained. */
    status: number;
    contentType?: string;
    /** First bytes of the body (up to 1 KiB), after redirects. */
    head?: Uint8Array;
    /** A 503 whose `Proxy-Status` field reports `connection_limit_reached`. */
    connectionLimitReached?: true;
}

/**
 * Reads the first bytes a stream URL serves, so the renderer can pick the
 * engine from the response instead of the URL shape (#1959, #2429). Runs
 * only after the URL-chosen engine failed to start, never up front: it is a
 * second connection, and a live stream never ends, so the body is cut off
 * as soon as enough of it has arrived.
 */
export async function runStreamSniff(
    payload: Omit<StreamProbePayload, 'method'>
): Promise<StreamSniffResponse> {
    const config: AxiosRequestConfig = {
        method: 'GET',
        url: payload.url,
        headers: {
            'User-Agent': payload.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
            ...(payload.referer?.trim()
                ? { Referer: payload.referer.trim() }
                : {}),
            ...(payload.origin?.trim()
                ? { Origin: payload.origin.trim() }
                : {}),
        },
        timeout: SNIFF_TIMEOUT_MS,
        responseType: 'stream',
        validateStatus: () => true,
    };
    try {
        const response = await requestWithValidatedRedirects(
            payload.url,
            config,
            {
                allowPrivateNetworkRedirects: false,
                allowPrivateNetworks: true,
                pinAllowedPrivateNetworkHosts: true,
            }
        );
        const contentType = headerValue(response.headers, 'content-type');
        const body = response.data as NodeJS.ReadableStream | undefined;
        const head =
            response.status >= 200 && response.status < 300 && body
                ? await readHead(body, SNIFF_BYTES, SNIFF_TIMEOUT_MS)
                : undefined;
        (body as { destroy?: () => void } | undefined)?.destroy?.();
        const connectionLimitReached =
            response.status === 503 &&
            isConnectionLimitProxyStatus(
                headerValue(response.headers, PROXY_STATUS_HEADER)
            );
        return {
            status: response.status,
            ...(contentType ? { contentType } : {}),
            ...(head ? { head } : {}),
            ...(connectionLimitReached ? { connectionLimitReached } : {}),
        };
    } catch {
        return { status: 0 };
    }
}

function headerValue(headers: unknown, name: string): string | undefined {
    if (!headers || typeof headers !== 'object') return undefined;
    const value = (headers as Record<string, unknown>)[name];
    return typeof value === 'string' ? value : undefined;
}

function readHead(
    body: NodeJS.ReadableStream,
    limit: number,
    timeoutMs: number
): Promise<Uint8Array> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];
        let length = 0;
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            body.removeListener('data', onData);
            body.removeListener('end', finish);
            body.removeListener('error', finish);
            resolve(new Uint8Array(Buffer.concat(chunks).subarray(0, limit)));
        };
        const onData = (chunk: Buffer | string) => {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(buffer);
            length += buffer.length;
            if (length >= limit) finish();
        };
        const timer = setTimeout(finish, timeoutMs);
        body.on('data', onData);
        body.once('end', finish);
        body.once('error', finish);
    });
}

export function registerStreamProbeHandlers(): void {
    ipcMain.handle(
        'STREAM_SNIFF_URL',
        async (_event, payload: Omit<StreamProbePayload, 'method'>) =>
            runStreamSniff(payload)
    );

    ipcMain.handle(
        'STREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => runStreamProbe(payload)
    );

    // Retained for the Xtream catchup variant probe, which predates this
    // module and whose renderer call site still uses the old channel.
    ipcMain.handle(
        'XTREAM_PROBE_URL',
        async (_event, payload: StreamProbePayload) => runStreamProbe(payload)
    );
}
