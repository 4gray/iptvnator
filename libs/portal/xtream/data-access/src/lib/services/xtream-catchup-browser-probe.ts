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
 * Catch-up probe for the web version (browser PWA, self-hosted Docker), which
 * has no desktop bridge to probe with. Only HLS candidates are checked: an
 * archive playlist can be seeked anywhere, while the MPEG-TS fallback can
 * only be seeked inside what is already buffered. The playlist is small, so
 * it is read whole and must start with `#EXTM3U`; anything else, a CORS
 * refusal or a timeout answers 0 so the caller keeps the TS fallback.
 */
export async function probeXtreamCatchupInBrowser(
    url: string,
    fetchFn: typeof fetch | undefined = globalThis.fetch
): Promise<number> {
    if (typeof fetchFn !== 'function' || !isXtreamCatchupHlsUrl(url)) {
        return 0;
    }

    const controller = new AbortController();
    const timer = setTimeout(
        () => controller.abort(),
        BROWSER_PROBE_TIMEOUT_MS
    );
    try {
        const response = await fetchFn(url, {
            cache: 'no-store',
            credentials: 'omit',
            signal: controller.signal,
        });
        if (!response.ok) return response.status;
        const body = await response.text();
        return body.trimStart().startsWith('#EXTM3U') ? response.status : 0;
    } catch {
        return 0;
    } finally {
        clearTimeout(timer);
    }
}
