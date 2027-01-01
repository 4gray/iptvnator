/**
 * Playback CORS compatibility for the built-in web players (#622).
 *
 * hls.js and mpegts.js fetch streams with CORS. Many IPTV panels answer with a
 * `302` (or a final response) that carries no `Access-Control-Allow-Origin`,
 * so Chromium blocks the request although VLC and MPV play the same URL.
 *
 * The main process adds the missing header, and only that header, to
 * responses that belong to the stream the user selected:
 *
 * - a request whose URL equals the selected stream URL;
 * - every redirect hop of such a request (Electron keeps the request id);
 * - media requests in the directory of an HLS playlist that one of those
 *   requests loaded, limited to playlist, segment and key extensions.
 *
 * It never adds `Access-Control-Allow-Credentials`, never replaces an
 * existing `Access-Control-Allow-Origin`, and keeps `webSecurity` on. The
 * scope is replaced whenever the renderer configures headers for another
 * stream. The PWA has no main process; browser CORS rules apply there.
 */

const ADMITTED_RESOURCE_TYPES = new Set(['xhr', 'media', 'other']);
const HLS_CHILD_EXTENSIONS =
    /\.(m3u8|m3u|ts|m4s|mp4|m4a|m4v|aac|mp3|vtt|webvtt|key|cmfv|cmfa)$/i;
const HLS_CONTENT_TYPE = /mpegurl/i;
const MAX_HLS_DIRECTORIES = 16;
const MAX_ADMITTED_REQUESTS = 256;

interface PlaybackCorsScope {
    streamUrl: string;
    webContentsId?: number;
    hlsDirectories: string[];
}

let scope: PlaybackCorsScope | null = null;
/** Admitted request id → the Origin the browser sent on its latest hop. */
const admittedRequests = new Map<number, string>();

function parseHttpUrl(value: string): URL | null {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:'
            ? url
            : null;
    } catch {
        return null;
    }
}

function readHeader(
    headers: Record<string, string | string[]> | undefined,
    name: string
): string | undefined {
    if (!headers) return undefined;
    const key = Object.keys(headers).find(
        (candidate) => candidate.toLowerCase() === name
    );
    if (!key) return undefined;
    const value = headers[key];
    return Array.isArray(value) ? value[0] : value;
}

function directoryOf(url: URL): string {
    const path = url.pathname;
    return `${url.origin}${path.slice(0, path.lastIndexOf('/') + 1)}`;
}

function isHlsChildRequest(url: URL, current: PlaybackCorsScope): boolean {
    if (!HLS_CHILD_EXTENSIONS.test(url.pathname)) return false;
    const location = `${url.origin}${url.pathname}`;
    return current.hlsDirectories.some((directory) =>
        location.startsWith(directory)
    );
}

/** Points the CORS grant at the stream the renderer is about to play. */
export function setPlaybackCorsScope(
    streamUrl: string | null | undefined,
    webContentsId?: number
): void {
    admittedRequests.clear();
    const url = streamUrl ? parseHttpUrl(streamUrl) : null;
    scope = url
        ? { streamUrl: url.href, webContentsId, hlsDirectories: [] }
        : null;
}

/** Drops the grant when the playback that owned `streamUrl` ends. */
export function releasePlaybackCorsScope(streamUrl: string): void {
    const url = parseHttpUrl(streamUrl);
    if (scope && url && scope.streamUrl === url.href) {
        setPlaybackCorsScope(null);
    }
}

/**
 * Called from the single `onBeforeSendHeaders` listener for every hop. Admits
 * a new request when it targets the selected stream (or an HLS child of it)
 * and records the Origin the browser sent, which can become `null` after a
 * cross-origin redirect.
 */
export function notePlaybackCorsRequest(
    details: Pick<
        Electron.OnBeforeSendHeadersListenerDetails,
        'id' | 'url' | 'method' | 'resourceType' | 'webContentsId'
    >,
    requestHeaders: Record<string, string>
): void {
    const current = scope;
    if (!current || details.method !== 'GET') return;
    const browserOrigin = readHeader(requestHeaders, 'origin');
    if (!browserOrigin) return;

    if (!admittedRequests.has(details.id)) {
        if (!ADMITTED_RESOURCE_TYPES.has(details.resourceType)) return;
        if (
            current.webContentsId !== undefined &&
            details.webContentsId !== current.webContentsId
        ) {
            return;
        }
        const url = parseHttpUrl(details.url);
        if (
            !url ||
            (url.href !== current.streamUrl && !isHlsChildRequest(url, current))
        ) {
            return;
        }
        if (admittedRequests.size >= MAX_ADMITTED_REQUESTS) {
            // Completion events normally keep this small; never grow unbounded.
            const [oldest] = admittedRequests.keys();
            admittedRequests.delete(oldest);
        }
    }
    admittedRequests.set(details.id, browserOrigin);
}

function rememberHlsDirectory(
    details: Pick<
        Electron.OnHeadersReceivedListenerDetails,
        'url' | 'statusCode'
    >,
    headers: Record<string, string[]>
): void {
    const current = scope;
    const url = parseHttpUrl(details.url);
    if (
        !current ||
        !url ||
        details.statusCode < 200 ||
        details.statusCode >= 300
    )
        return;
    const contentType = readHeader(headers, 'content-type') ?? '';
    if (!HLS_CONTENT_TYPE.test(contentType) && !/\.m3u8?$/i.test(url.pathname))
        return;
    const directory = directoryOf(url);
    if (current.hlsDirectories.includes(directory)) return;
    current.hlsDirectories.push(directory);
    if (current.hlsDirectories.length > MAX_HLS_DIRECTORIES) {
        current.hlsDirectories.shift();
    }
}

/**
 * Returns the response headers to use, or `undefined` to leave the response
 * untouched. Status line, `Location` and every other header are preserved.
 */
export function applyPlaybackCorsHeaders(
    details: Pick<
        Electron.OnHeadersReceivedListenerDetails,
        'id' | 'url' | 'statusCode' | 'responseHeaders'
    >
): Record<string, string[]> | undefined {
    const browserOrigin = admittedRequests.get(details.id);
    if (browserOrigin === undefined || !scope) return undefined;

    const headers = { ...(details.responseHeaders ?? {}) };
    rememberHlsDirectory(details, headers);
    if (readHeader(headers, 'access-control-allow-origin') !== undefined) {
        return undefined;
    }
    headers['Access-Control-Allow-Origin'] = [browserOrigin];
    return headers;
}

export function forgetPlaybackCorsRequest(requestId: number): void {
    admittedRequests.delete(requestId);
}

/** Test-only: the current scope's learned HLS directories. */
export function playbackCorsDirectoriesForTesting(): readonly string[] {
    return scope?.hlsDirectories ?? [];
}
