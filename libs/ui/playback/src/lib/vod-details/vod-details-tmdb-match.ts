import {
    getVodId,
    getXtreamVodInfo,
    isStalkerSeriesItem,
    type VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import type { TmdbMatchContext } from '@iptvnator/shared/tmdb-runtime';

/** What a corrected TMDB match is stored under; null when nothing names it. */
export function vodDetailsTmdbMatch(
    item: VodDetailsItem,
    title: string
): TmdbMatchContext | null {
    const itemId = String(getVodId(item) ?? '').trim();
    if (
        !item.playlistId ||
        !itemId ||
        (item.type !== 'stalker' && item.type !== 'xtream')
    )
        return null;
    return {
        identity: {
            provider: item.type,
            ...(item.type === 'stalker' ? { catalog: 'vod' as const } : {}),
            playlistId: item.playlistId,
            mediaType:
                item.type === 'stalker' &&
                (item.data.info.tmdb_media_type === 'tv' ||
                    isStalkerSeriesItem(
                        item.data as typeof item.data & {
                            is_series?: unknown;
                            series?: unknown;
                        }
                    ))
                    ? 'tv'
                    : 'movie',
            itemId,
        },
        title,
        tmdbId:
            Number(
                item.type === 'stalker'
                    ? item.data.info.tmdb_id
                    : getXtreamVodInfo(item.data)?.tmdb_id
            ) || null,
    };
}
