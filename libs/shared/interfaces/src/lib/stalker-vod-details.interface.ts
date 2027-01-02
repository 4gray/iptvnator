import type { ContentCertification } from './content-certification';
import {
    TmdbCountryFacet,
    TmdbEnrichedCastMember,
    TmdbGenreFacet,
    TmdbMediaType,
    TmdbRecommendation,
    TmdbSeriesStatus,
} from './tmdb.interface';

/**
 * Stalker portal VOD details response structure.
 * Contains movie metadata from Stalker/Ministra portals.
 */
export interface StalkerVodDetails {
    /** Unique identifier for the VOD item */
    id: string;
    /** Command string used to play the stream (e.g., "/media/file_123.mpg") */
    cmd: string;
    /** VOD metadata */
    info: StalkerVodInfo;
}

export interface StalkerVodInfo {
    /** Original provider metadata, retained across enriched favorites/recent snapshots. */
    tmdb_provider_info?: Omit<StalkerVodInfo, 'tmdb_provider_info'>;
    /** Distinguishes confirmed automatic matches from saved manual overrides. */
    tmdb_match_mode?: 'automatic' | 'manual';
    /** All country classifications supplied by TMDB. */
    tmdb_certifications?: readonly ContentCertification[];
    /** Poster/cover image URL */
    movie_image: string;
    /** Plot description */
    description: string;
    /** Formatted/system title (often generic like "video_name_format") */
    name: string;
    /** Original title (preferred, more descriptive) */
    o_name?: string;
    /** The name in the portal's lists, when `name` is another one. */
    listed_name?: string;
    /** Comma-separated list of actors */
    actors: string;
    /** Director name */
    director: string;
    /** Release date (format varies) */
    releasedate: string;
    /** Genre(s) */
    genre: string;
    /** IMDB rating as string */
    rating_imdb: string;
    /** Kinopoisk rating as string */
    rating_kinopoisk: string;
    /** Populated by TMDB enrichment; absent in raw portal responses */
    tmdb_cast?: TmdbEnrichedCastMember[];
    /** Directors (movies) / creators (series) as clickable person chips */
    tmdb_directors?: TmdbEnrichedCastMember[];
    /** Series production status (token, never a raw TMDB string) */
    tmdb_status?: TmdbSeriesStatus;
    /** TMDB backdrop URL — Stalker portals never provide one themselves */
    tmdb_backdrop?: string;
    /**
     * The show's TMDB poster, kept when `movie_image` is the art of the one
     * season the title names; shown if the item turns out to hold several.
     */
    tmdb_show_poster?: string;
    /** TMDB title logo (wordmark) URL */
    tmdb_logo?: string;
    /** YouTube trailer key from TMDB — Stalker portals provide no trailers */
    tmdb_trailer?: string;
    /** Populated by TMDB enrichment */
    tmdb_recommendations?: TmdbRecommendation[];
    /** Matched TMDB id — enables lazy season/episode enrichment */
    tmdb_id?: number;
    /** Populated by TMDB enrichment; per-entry clickable Discover chips */
    tmdb_genres?: TmdbGenreFacet[];
    tmdb_countries?: TmdbCountryFacet[];
    /**
     * Media type the enrichment matched this item as. Stalker embedded-VOD
     * series route as movies structurally, so the shared detail view needs
     * this to send Discover clicks to the right media type.
     */
    tmdb_media_type?: TmdbMediaType;
    /** See `XtreamVodInfo.tmdb_supplied_release_date` — same contract */
    tmdb_supplied_release_date?: boolean;
}
