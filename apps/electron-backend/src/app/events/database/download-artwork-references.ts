import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import { downloadArtworkKey } from '../../services/download-artwork-store';
import { normalizeDownloadArtworkUrl } from './download-artwork-url';

/** Cast/creator portraits cached per snapshot (poster, backdrop and still are always eligible). */
export const DOWNLOAD_ARTWORK_MAX_PROFILES = 6;

export interface DownloadArtworkRow {
    readonly status: string;
    readonly url: string;
    readonly posterUrl?: string | null;
    readonly metadataSnapshot?: DownloadMetadataSnapshot;
}

export interface DownloadArtworkReference {
    readonly url: string;
    /** The row's stream URL; artwork on the same host may be on a LAN provider. */
    readonly streamUrl: string;
}

function safeArtworkUrl(value: string | null | undefined): string | undefined {
    try {
        return normalizeDownloadArtworkUrl(value ?? undefined);
    } catch {
        return undefined;
    }
}

/**
 * The artwork one row may keep offline, most important first: poster,
 * backdrop, the row's own provider poster, the episode still, then a capped
 * number of cast/creator portraits. Every URL passes the same safety policy
 * as snapshot persistence, so a legacy row's unchecked `posterUrl` cannot be
 * fetched unless it would also be accepted into a snapshot.
 */
export function collectDownloadArtworkUrls(row: DownloadArtworkRow): string[] {
    const snapshot = row.metadataSnapshot;
    const people = [...(snapshot?.cast ?? []), ...(snapshot?.creators ?? [])]
        .map((person) => person.profileUrl)
        .slice(0, DOWNLOAD_ARTWORK_MAX_PROFILES);
    const urls = [
        snapshot?.posterUrl,
        snapshot?.backdropUrl,
        row.posterUrl,
        snapshot?.episode?.stillUrl,
        ...people,
    ]
        .map(safeArtworkUrl)
        .filter((url): url is string => url !== undefined && url !== row.url);
    return [...new Set(urls)];
}

/**
 * Artwork referenced by completed rows, keyed by cache key. Only completed
 * rows pin artwork: queued or failed rows still show remote images and are
 * cached when they complete. A completed row whose media file is missing
 * keeps its artwork so a restored file is whole again.
 */
export function collectReferencedDownloadArtwork(
    rows: readonly DownloadArtworkRow[]
): Map<string, DownloadArtworkReference> {
    const referenced = new Map<string, DownloadArtworkReference>();
    for (const row of rows) {
        if (row.status !== 'completed') continue;
        for (const url of collectDownloadArtworkUrls(row)) {
            const key = downloadArtworkKey(url);
            if (!referenced.has(key)) {
                referenced.set(key, { streamUrl: row.url, url });
            }
        }
    }
    return referenced;
}
