import type { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import {
    offlineEpisodeCoordinate,
    offlineEpisodeTitle,
} from './download-offline-detail.presentation';
import type {
    DownloadOfflineEpisode,
    DownloadOfflineSeason,
} from './download-offline-detail.viewmodel';

/** A downloaded episode dressed for the shared `app-episode-item`. */
export interface OfflineEpisodeItem {
    readonly row: DownloadOfflineEpisode;
    readonly episode: XtreamSerieEpisode;
    /** "S01E02 Title": names the row's play and overflow actions. */
    readonly label: string;
    /** `?` where the episode number is unknown; the number otherwise. */
    readonly numberLabel: string;
    readonly hasStill: boolean;
    readonly hasPlot: boolean;
}

/**
 * The snapshot keeps the episode's title, plot and still at download time;
 * those are what the portal row shows too. Nothing here is fetched: the
 * still is the row's display URL (the cached copy once the artwork is on
 * disk, the stored remote URL until then) and falls back to the dimmed
 * thumbnail.
 */
export function toOfflineEpisodeItem(
    row: DownloadOfflineEpisode
): OfflineEpisodeItem {
    const metadata = row.episodeMetadata;
    const title = offlineEpisodeTitle(row.item, metadata?.title);
    const stillUrl = row.stillUrl?.trim() || undefined;
    const plot = metadata?.plot?.trim() || undefined;
    return {
        row,
        episode: {
            id: String(row.item.id),
            episode_num: row.episodeNumber ?? 0,
            title,
            container_extension: '',
            info: {
                ...(plot ? { plot } : {}),
                ...(stillUrl ? { movie_image: stillUrl } : {}),
            },
            custom_sid: '',
            added: '',
            season: row.seasonNumber ?? 0,
            direct_source: '',
        },
        label: `${offlineEpisodeCoordinate(row.seasonNumber, row.episodeNumber)} ${title}`,
        numberLabel:
            row.episodeNumber === null ? '?' : String(row.episodeNumber),
        hasStill: Boolean(stillUrl),
        hasPlot: Boolean(plot),
    };
}

export function offlineEpisodeItems(
    season: DownloadOfflineSeason | null | undefined
): readonly OfflineEpisodeItem[] {
    return season?.episodes.map(toOfflineEpisodeItem) ?? [];
}

/**
 * Like a portal season without stills or plots: compact rows, no
 * thumbnail column and no grid choice.
 */
export function offlineEpisodesAreBare(
    items: readonly OfflineEpisodeItem[]
): boolean {
    return items.every((item) => !item.hasStill && !item.hasPlot);
}
