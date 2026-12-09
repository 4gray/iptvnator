/**
 * Display-only mapping from remote artwork URLs to the app-owned cached copies
 * the Electron backend reports per row (`offlineArtwork`). Snapshots keep their
 * remote URLs — never persist a mapped URL. See "Offline artwork" in
 * docs/architecture/download-manager.md.
 */
export type OfflineArtworkLookup = ReadonlyMap<string, string>;

interface OfflineArtworkSource {
    readonly offlineArtwork?: Readonly<Record<string, string>>;
}

const LOCAL_ARTWORK_URL = /^iptvnator-artwork:\/\/image\/[0-9a-f]{64}$/;

export const EMPTY_OFFLINE_ARTWORK: OfflineArtworkLookup = new Map();

/**
 * Merges the rows' cached artwork. Artwork is cached by URL, so a series
 * poster cached through any member serves every member and a refreshed
 * snapshot that still names the same URL.
 */
export function offlineArtworkLookup(
    items: readonly OfflineArtworkSource[]
): OfflineArtworkLookup {
    const lookup = new Map<string, string>();
    for (const item of items) {
        for (const [remote, local] of Object.entries(
            item.offlineArtwork ?? {}
        )) {
            if (LOCAL_ARTWORK_URL.test(local)) lookup.set(remote, local);
        }
    }
    return lookup.size === 0 ? EMPTY_OFFLINE_ARTWORK : lookup;
}

/** The cached copy when one exists, otherwise the trimmed remote URL. */
export function offlineArtworkUrl(
    url: string | null | undefined,
    lookup: OfflineArtworkLookup
): string | undefined {
    const remote = url?.trim();
    if (!remote) return undefined;
    return lookup.get(remote) ?? remote;
}
