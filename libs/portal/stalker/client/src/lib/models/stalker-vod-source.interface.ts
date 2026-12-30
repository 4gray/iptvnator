import type { StalkerVodInfo } from '@iptvnator/shared/interfaces';

/**
 * Loose source shape coming from Stalker responses / favorites payloads.
 * Keep optional to model heterogeneous portal responses.
 */
export interface StalkerVodSource {
    id?: string | number;
    stream_id?: string | number;
    movie_id?: string | number;
    series_id?: string | number;
    cmd?: string;
    /** Embedded episode numbers, or a scalar series marker on some panels. */
    series?: unknown;
    has_files?: number;
    /**
     * Temporary-link flags the portal sets on a row. Carried through every
     * normalizer because playback and downloads read them to decide whether
     * `create_link` is required — dropping one fails open.
     */
    use_http_tmp_link?: unknown;
    use_load_balancing?: unknown;
    is_series?: boolean | number | string | null | undefined;
    video_id?: string;
    category_id?: string | number;
    title?: string;
    cover?: string;
    logo?: string;
    screenshot_uri?: string;
    name?: string;
    o_name?: string;
    description?: string;
    actors?: string;
    director?: string;
    releasedate?: string;
    year?: string;
    genre?: string;
    genres_str?: string;
    rating_imdb?: string | number;
    rating_kinopoisk?: string | number;
    info?: Partial<StalkerVodInfo> | null;
}
