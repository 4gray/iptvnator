import { isPortalPlaybackWatched } from '@iptvnator/portal/shared/util';
import type { DownloadItem } from '@iptvnator/services/downloads';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';

/** Finished downloads the active profile has watched to the end. */
export interface WatchedDownloads {
    readonly ids: readonly number[];
    readonly bytes: number;
}

export const NO_WATCHED_DOWNLOADS: WatchedDownloads = { ids: [], bytes: 0 };

/**
 * Movies and episodes whose file is on disk. Recordings and archive
 * downloads have no watch progress, so they never qualify.
 */
export function deletableDownloads(
    downloads: readonly DownloadItem[]
): DownloadItem[] {
    return downloads.filter(
        (download) =>
            download.status === 'completed' &&
            (download.contentType === 'vod' ||
                download.contentType === 'episode') &&
            !!download.filePath &&
            download.fileAvailability !== 'missing'
    );
}

/** Matches downloads to positions by source, content id and type. */
export function findWatchedDownloads(
    downloads: readonly DownloadItem[],
    positionsBySource: ReadonlyMap<string, readonly PlaybackPositionData[]>
): WatchedDownloads {
    const ids: number[] = [];
    let bytes = 0;
    for (const download of deletableDownloads(downloads)) {
        const watched = positionsBySource
            .get(download.playlistId)
            ?.some(
                (position) =>
                    position.contentXtreamId === download.xtreamId &&
                    position.contentType === download.contentType &&
                    isPortalPlaybackWatched(position)
            );
        if (!watched) continue;
        ids.push(download.id);
        bytes += download.totalBytes ?? download.bytesDownloaded ?? 0;
    }
    return { ids, bytes };
}
