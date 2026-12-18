import { InjectionToken } from '@angular/core';
import { PLAYBACK_SNIFF_BYTES } from '@iptvnator/playback/util';
import {
    isConnectionLimitProxyStatus,
    PROXY_STATUS_HEADER,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { StreamHead, StreamHeadReader } from './web-player-source-sniff';

const SNIFF_TIMEOUT_MS = 6000;

/**
 * Reads the first bytes of a stream for engine sniffing.
 *
 * Electron asks the main process, which follows redirects with the playlist
 * headers and is not subject to CORS. The PWA reads them with `fetch`: the
 * failed engine (mpegts.js, hls.js) already loaded the same URL with CORS, so
 * the browser lets this request through too. Where it does not (a native
 * `<video>` source on a host without CORS headers), the read fails and the
 * original diagnostic stands.
 *
 * A refusal yields `null`, except a 503 that reports a connection limit. A
 * browser shows that field only same-origin or when the server exposes it.
 */
export async function readStreamHead(
    playback: ResolvedPortalPlayback,
    signal: AbortSignal
): Promise<StreamHead | null> {
    const electron =
        typeof window !== 'undefined' ? window.electron : undefined;
    if (typeof electron?.sniffStreamUrl === 'function') {
        const result = await electron.sniffStreamUrl(playback.streamUrl, {
            userAgent: playback.userAgent ?? playback.headers?.['User-Agent'],
            referer: playback.referer ?? playback.headers?.['Referer'],
            origin: playback.origin ?? playback.headers?.['Origin'],
        });
        if (signal.aborted) return null;
        if (result.connectionLimitReached) {
            return { connectionLimitReached: true };
        }
        if (result.status < 200 || result.status >= 300) return null;
        return { head: result.head, contentType: result.contentType };
    }
    if (typeof fetch !== 'function') return null;
    return fetchStreamHead(playback.streamUrl, signal);
}

export async function fetchStreamHead(
    url: string,
    signal: AbortSignal,
    limit = PLAYBACK_SNIFF_BYTES,
    timeoutMs = SNIFF_TIMEOUT_MS
): Promise<StreamHead | null> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, timeoutMs);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            cache: 'no-store',
            credentials: 'omit',
        });
        if (!response.ok) {
            return response.status === 503 &&
                isConnectionLimitProxyStatus(
                    response.headers.get(PROXY_STATUS_HEADER)
                )
                ? { connectionLimitReached: true }
                : null;
        }
        const contentType = response.headers.get('content-type') ?? undefined;
        const reader = response.body?.getReader();
        if (!reader) return { contentType };
        const head = new Uint8Array(limit);
        let length = 0;
        try {
            while (length < limit) {
                const { done, value } = await reader.read();
                if (done || !value) break;
                const take = Math.min(value.length, limit - length);
                head.set(value.subarray(0, take), length);
                length += take;
            }
        } finally {
            // A live stream never ends; stop it as soon as we have enough.
            void reader.cancel().catch(() => undefined);
        }
        return { head: head.subarray(0, length), contentType };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        controller.abort();
    }
}

/**
 * Production reads the real stream. `null` turns engine sniffing off, which
 * specs that pin the first failure's diagnostic use.
 */
export const STREAM_HEAD_READER = new InjectionToken<StreamHeadReader | null>(
    'STREAM_HEAD_READER',
    { providedIn: 'root', factory: () => readStreamHead }
);
