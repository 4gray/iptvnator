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
