/**
 * HLS redirect pre-resolution for Embedded MPV (#1688).
 *
 * The bundled libmpv/FFmpeg resolves relative URIs in an HLS playlist against
 * the URL it was asked to open, not the URL a 302 redirect landed on. A
 * playlist entry such as `https://redirector.example/channel` that redirects
 * to `https://cdn.example/live/master.m3u8?token=…` therefore makes it request
 * `https://redirector.example/<variant>.m3u8`, which answers 404.
 *
 * Before the main process hands a playlist-like URL to MPV, it follows the
 * redirects once itself, with the headers the stream plays with, and passes
 * the final URL on when that URL serves an HLS playlist. Anything unexpected
 * (no redirect, not HLS, an error, a timeout) keeps the original URL, so MPV
 * behaves exactly as before.
 */

import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import {
    requestWithValidatedRedirects,
    type ValidatedAxiosRequestConfig,
    type ValidatedAxiosResponse,
} from '../util/validated-axios';
import type { RemoteUrlPolicy } from '../events/url-safety';

export const HLS_REDIRECT_TIMEOUT_MS = 4000;
/** What libmpv sends when the playback sets no User-Agent. */
const MPV_DEFAULT_USER_AGENT = 'libmpv';

const HLS_CONTENT_TYPE = /mpegurl/i;
const HLS_PATH = /\.m3u8?$/i;

export type HlsRedirectRequest = (
    url: string,
    config: ValidatedAxiosRequestConfig,
    policy: RemoteUrlPolicy
) => Promise<ValidatedAxiosResponse<unknown>>;

/**
 * Only URLs that can be an HLS playlist are probed: an explicit `.m3u8`/`.m3u`
 * path, or a path without an extension (redirect services and many panels).
 * A `.ts`, `.mp4` or `.mkv` URL is a media stream that must not be opened
 * twice, since many providers count concurrent connections.
 */
export function mayBeHlsPlaylistUrl(rawUrl: string): boolean {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return false;
    }
    const lastSegment = url.pathname.split('/').pop() ?? '';
    return HLS_PATH.test(lastSegment) || !lastSegment.includes('.');
}

function buildHeaders(
    playback: ResolvedPortalPlayback
): Record<string, string> {
    const headers: Record<string, string> = { ...(playback.headers ?? {}) };
    const userAgent = playback.userAgent?.trim();
    // Ask exactly like MPV will: a server that varies by User-Agent must
    // answer the lookup and the playback the same way.
    headers['User-Agent'] = userAgent || MPV_DEFAULT_USER_AGENT;
    if (playback.referer?.trim()) {
        headers['Referer'] = playback.referer.trim();
    }
    if (playback.origin?.trim()) {
        headers['Origin'] = playback.origin.trim();
    }
    return headers;
}

function readContentType(response: ValidatedAxiosResponse<unknown>): string {
    const value = (response.headers as Record<string, unknown> | undefined)?.[
        'content-type'
    ];
    return typeof value === 'string' ? value : '';
}

function servesHlsPlaylist(response: ValidatedAxiosResponse<unknown>): boolean {
    if (HLS_CONTENT_TYPE.test(readContentType(response))) {
        return true;
    }
    try {
        return HLS_PATH.test(new URL(response.finalUrl).pathname);
    } catch {
        return false;
    }
}

/** Only the headers matter; release the body without reading it. */
function releaseBody(response: ValidatedAxiosResponse<unknown> | null): void {
    (response?.data as { destroy?: () => void } | undefined)?.destroy?.();
}

/**
 * Returns the playback with `streamUrl` replaced by the redirect target when
 * the URL redirects to an HLS playlist, or the same playback object otherwise.
 * Never throws.
 */
export async function resolveHlsRedirectForEmbeddedMpv(
    playback: ResolvedPortalPlayback,
    request: HlsRedirectRequest = requestWithValidatedRedirects
): Promise<ResolvedPortalPlayback> {
    const streamUrl = playback.streamUrl;
    if (!streamUrl || playback.drm || !mayBeHlsPlaylistUrl(streamUrl)) {
        return playback;
    }

    // One budget for the whole lookup: every redirect hop is its own axios
    // request, so a per-request timeout alone would restart at each hop.
    const controller = new AbortController();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<null>((resolve) => {
        deadline = setTimeout(() => {
            controller.abort();
            resolve(null);
        }, HLS_REDIRECT_TIMEOUT_MS);
    });
    const lookup = request(
        streamUrl,
        {
            method: 'GET',
            headers: buildHeaders(playback),
            timeout: HLS_REDIRECT_TIMEOUT_MS,
            signal: controller.signal,
            responseType: 'stream',
            validateStatus: () => true,
        },
        {
            // Same policy as the stream probe: a LAN source is fine, a
            // public URL redirecting into the LAN is not.
            allowPrivateNetworks: true,
            allowPrivateNetworkRedirects: false,
            pinAllowedPrivateNetworkHosts: true,
        }
    ).catch(() => null);
    const response = await Promise.race([lookup, expired]);
    clearTimeout(deadline);
    if (!response) {
        // A hop that answers after the deadline still releases its body.
        void lookup.then((late) => releaseBody(late));
        return playback;
    }

    releaseBody(response);

    const finalUrl = response.finalUrl;
    if (
        !finalUrl ||
        finalUrl === streamUrl ||
        response.status < 200 ||
        response.status >= 300 ||
        !servesHlsPlaylist(response)
    ) {
        return playback;
    }
    return { ...playback, streamUrl: finalUrl };
}

/**
 * Automatic reconnects must go back to the URL the user picked: a redirect
 * target is often a short-lived signed playlist or one CDN edge. The
 * reconnect coordinator reloads synchronously, so a reload uses the last
 * resolved target at once and refreshes it in the background from the
 * original URL; a later attempt then gets a fresh target.
 */
export class EmbeddedMpvHlsRedirectMemory {
    private readonly targets = new Map<
        string,
        { sourceUrl: string; targetUrl: string }
    >();

    constructor(
        private readonly resolve: (
            playback: ResolvedPortalPlayback
        ) => Promise<ResolvedPortalPlayback> = resolveHlsRedirectForEmbeddedMpv
    ) {}

    remember(sessionId: string, sourceUrl: string, targetUrl: string): void {
        if (sourceUrl && targetUrl && sourceUrl !== targetUrl) {
            this.targets.set(sessionId, { sourceUrl, targetUrl });
        } else {
            this.targets.delete(sessionId);
        }
    }

    forget(sessionId: string): void {
        this.targets.delete(sessionId);
    }

    /** `playback` is the user's original playback the reconnect reloads. */
    forReload(
        sessionId: string,
        playback: ResolvedPortalPlayback
    ): ResolvedPortalPlayback {
        const entry = this.targets.get(sessionId);
        if (!entry || entry.sourceUrl !== playback.streamUrl) {
            return playback;
        }
        void this.resolve(playback).then((fresh) => {
            if (this.targets.get(sessionId) === entry) {
                entry.targetUrl = fresh.streamUrl;
            }
        });
        return { ...playback, streamUrl: entry.targetUrl };
    }
}

export const embeddedMpvHlsRedirectMemory = new EmbeddedMpvHlsRedirectMemory();
