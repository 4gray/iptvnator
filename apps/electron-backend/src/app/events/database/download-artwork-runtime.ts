import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { getDownloadArtworkStore } from '../../services/download-artwork-protocol';
import { DownloadArtworkCache } from './download-artwork-cache';
import { fetchDownloadArtwork } from './download-artwork-fetch';
import { broadcastDownloadUpdate } from './download-broadcast';
import { decodeDownloadMetadataSnapshot } from './download-metadata-snapshot';

let cache: DownloadArtworkCache | null = null;

export function getDownloadArtworkCache(): DownloadArtworkCache {
    cache ??= new DownloadArtworkCache({
        fetch: (url, streamUrl) => fetchDownloadArtwork(url, streamUrl),
        loadRows: async () => {
            const db = await getDatabase();
            const rows = await db
                .select({
                    metadataSnapshot: schema.downloads.metadataSnapshot,
                    posterUrl: schema.downloads.posterUrl,
                    status: schema.downloads.status,
                    url: schema.downloads.url,
                })
                .from(schema.downloads);
            return rows.map((row) => ({
                ...row,
                metadataSnapshot: decodeDownloadMetadataSnapshot(
                    row.metadataSnapshot
                ),
            }));
        },
        onChanged: broadcastDownloadUpdate,
        store: getDownloadArtworkStore(),
    });
    return cache;
}

/**
 * Triggers after completion, metadata refresh/backfill, removal, clearing
 * and startup. Never awaited by those flows: artwork must not delay or fail
 * a download operation.
 */
export function scheduleDownloadArtworkReconcile(): void {
    void getDownloadArtworkCache().schedule();
}
