/**
 * Tells the database worker that the M3U search index may have work: a
 * playlist document was written, or a search met a playlist without a
 * ready index. Operations only signal; the worker decides when to build
 * (`workers/m3u-search-index-build.ts`). Without a listener (the main
 * process, tests) a signal does nothing.
 */
let listener: (() => void) | null = null;

export function setM3uSearchIndexWorkListener(next: (() => void) | null): void {
    listener = next;
}

export function signalM3uSearchIndexWork(): void {
    listener?.();
}

/** `IPTVNATOR_DISABLE_M3U_SEARCH_INDEX=1` keeps search on the documents. */
export function isM3uSearchIndexEnabled(): boolean {
    return process.env['IPTVNATOR_DISABLE_M3U_SEARCH_INDEX'] !== '1';
}
