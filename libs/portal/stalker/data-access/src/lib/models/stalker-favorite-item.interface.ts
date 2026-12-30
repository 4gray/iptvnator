import type { StalkerVodDetails } from '@iptvnator/shared/interfaces';
export type { StalkerVodSource } from '@iptvnator/portal/stalker/client';

export type StalkerSeriesFlag = true | 1 | '1';

/**
 * Normalized VOD item used by Stalker detail/favorites flows.
 */
export interface StalkerSelectedVodItem extends StalkerVodDetails {
    series?: unknown[];
    has_files?: number;
    is_series?: true;
    video_id?: string;
    category_id?: string;
    /** Preserved from the temporary-link flags in StalkerVodSource. */
    use_http_tmp_link?: unknown;
    use_load_balancing?: unknown;
}

/**
 * Favorite item persisted for Stalker portal.
 */
export interface StalkerFavoriteItem {
    id?: string | number;
    stream_id?: string | number;
    movie_id?: string | number;
    series_id?: string | number;
    category_id?: string;
    cmd?: string;
    name?: string;
    o_name?: string;
    logo?: string;
    details?: StalkerSelectedVodItem;
    [key: string]: unknown;
}
