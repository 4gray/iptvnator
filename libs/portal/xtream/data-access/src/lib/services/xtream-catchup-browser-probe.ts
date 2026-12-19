/** Gives up on a slow panel; the caller then falls back to MPEG-TS. */
const BROWSER_PROBE_TIMEOUT_MS = 8_000;

/**
 * Whether a catch-up URL asks for an HLS playlist: the REST form ends in
 * `.m3u8`, the legacy `timeshift.php` form carries `extension=m3u8`.
 */
export function isXtreamCatchupHlsUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return (
            parsed.pathname.toLowerCase().endsWith('.m3u8') ||
            parsed.searchParams.get('extension')?.toLowerCase() === 'm3u8'
        );
    } catch {
        return false;
    }
}

/**
 * The MPEG-TS form of an HLS catch-up URL (REST `.m3u8` -> `.ts`, legacy
 * `extension=m3u8` -> `ts`), or `undefined` for any other URL. The web
 * player switches to it when the HLS archive does not start.
 */
export function toXtreamCatchupTsUrl(url: string): string | undefined {
    if (!isXtreamCatchupHlsUrl(url)) return undefined;
    const parsed = new URL(url);
    if (parsed.searchParams.get('extension')?.toLowerCase() === 'm3u8') {
        parsed.searchParams.set('extension', 'ts');
    } else {
        parsed.pathname = parsed.pathname.replace(/\.m3u8$/i, '.ts');
    }
    return parsed.href;
}

/**
 * Catch-up probe for the web version (browser PWA, self-hosted Docker), which
 * has no desktop bridge to probe with. Only HLS candidates are checked: an
 * archive playlist can be seeked anywhere, while the MPEG-TS fallback can
 * only be seeked inside what is already buffered.
 *
 * A playlist alone proves little in a browser: panels often answer it with
 * CORS headers but serve the segments from another host without them, and
 * the player then waits forever. So the probe follows the playlist (and one
 * master-playlist level) to its first segment and only accepts the archive
 * when that segment answers too; the segment body is not downloaded.
 * Browsers that play HLS natively skip the segment check (see below).
 * Anything else, a CORS refusal or a timeout answers 0 so the caller keeps
 * the TS fallback.
 */
export async function probeXtreamCatchupInBrowser(
    url: string,
    fetchFn: typeof fetch | undefined = globalThis.fetch,
    nativeHls: () => boolean = canPlayHlsNatively
): Promise<number> {
    if (typeof fetchFn !== 'function' || !isXtreamCatchupHlsUrl(url)) {
        return 0;
    }

    const controller = new AbortController();
    const timer = setTimeout(
        () => controller.abort(),
        BROWSER_PROBE_TIMEOUT_MS
    );
    const init: RequestInit = {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
    };
    try {
        const response = await fetchFn(url, init);
        if (!response.ok) return response.status;
        const playlist = await response.text();
        if (!/^\s*#EXTM3U/.test(playlist)) return 0;
        // Native HLS (Safari, iOS; Video.js uses it there) loads segments
        // like a plain <video> and needs no CORS on them, so a refused
        // segment fetch says nothing about it.
        if (nativeHls()) return response.status;
        const reachable = await isFirstSegmentReachable(
            playlist,
            response.url || url,
            fetchFn,
            init,
            1
        );
        return reachable ? response.status : 0;
    } catch {
        return 0;
    } finally {
        clearTimeout(timer);
        // Stops the segment body the probe only needed the headers of.
        controller.abort();
    }
}

async function isFirstSegmentReachable(
    playlist: string,
    baseUrl: string,
    fetchFn: typeof fetch,
    init: RequestInit,
    masterLevelsLeft: number
): Promise<boolean> {
    if (!/^\s*#EXTM3U/.test(playlist)) return false;
    const uri = playlist
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0 && !line.startsWith('#'));
    if (!uri) return false;

    const next = new URL(uri, baseUrl).href;
    const response = await fetchFn(next, init);
    if (!response.ok) return false;
    if (!playlist.includes('#EXT-X-STREAM-INF')) return true;
    return (
        masterLevelsLeft > 0 &&
        isFirstSegmentReachable(
            await response.text(),
            response.url || next,
            fetchFn,
            init,
            masterLevelsLeft - 1
        )
    );
}

function canPlayHlsNatively(): boolean {
    return (
        typeof document !== 'undefined' &&
        document
            .createElement('video')
            .canPlayType('application/vnd.apple.mpegurl') !== ''
    );
}
