import type { TmdbMediaType } from './tmdb.interface';

/**
 * Represents a Stalker portal item stored in `Playlist.favorites` or
 * `Playlist.recentlyViewed` arrays.
 *
 * Stalker portals store favourites / recently-viewed as full objects
 * (unlike M3U playlists, which use a simple `string[]` of channel URLs).
 */
export interface StalkerPortalItem {
    /** Local collection discriminator, independent of a provider category ID. */
    favoriteContentType?: 'itv' | 'radio' | 'vod' | 'series';
    id?: string | number;
    stream_id?: string | number;
    series_id?: string | number;
    movie_id?: string | number;
    title?: string;
    /** Original name */
    o_name?: string;
    name?: string;
    cover?: string;
    /** Artwork borrowed from a matching favorite during collection projection. */
    favoriteArtwork?: {
        readonly url: string;
        readonly fillsCover: boolean;
        readonly tmdbMatch?: StalkerCoverMatch & {
            readonly mediaType: TmdbMediaType;
            readonly title?: string;
            readonly originalTitle?: string;
            readonly year?: number | null;
        };
    };
    logo?: string;
    poster_url?: string;
    /** Stalker content/category type such as 'itv', 'radio', 'vod', or 'series'. */
    category_id?: string | number;
    stream_type?: string;
    /** Radio marker returned by some Stalker portals for radio station lists. */
    radio?: boolean | number | string;
    is_series?: boolean | number | string;
    /** Embedded episode numbers, or a scalar series marker on some panels. */
    series?: unknown;
    added_at?: string | number;
    cmd?: string;
}

/** Activity type normalised across all providers. */
export type PortalActivityType = 'live' | 'movie' | 'series';
export interface StalkerCoverMatch {
    readonly tmdbId: number;
    readonly mode?: 'automatic' | 'manual';
    readonly original?: string;
}
