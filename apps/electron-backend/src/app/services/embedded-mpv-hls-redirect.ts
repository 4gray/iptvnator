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
import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces';
import {
    requestWithValidatedRedirects,
    type ValidatedAxiosRequestConfig,
    type ValidatedAxiosResponse,
} from '../util/validated-axios';
import type { RemoteUrlPolicy } from '../events/url-safety';

export const HLS_REDIRECT_TIMEOUT_MS = 4000;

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
    headers['User-Agent'] = userAgent || XTREAM_CLIENT_USER_AGENT;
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

    let response: ValidatedAxiosResponse<unknown>;
    try {
        response = await request(
            streamUrl,
            {
                method: 'GET',
                headers: buildHeaders(playback),
                timeout: HLS_REDIRECT_TIMEOUT_MS,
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
        );
    } catch {
        return playback;
    }

    // Only the headers matter; release the body without reading it.
    (response.data as { destroy?: () => void } | undefined)?.destroy?.();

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
