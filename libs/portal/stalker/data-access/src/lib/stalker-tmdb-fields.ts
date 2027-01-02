import type { StalkerVodInfo } from '@iptvnator/shared/interfaces';

type TmdbEnrichmentKey = Extract<keyof StalkerVodInfo, `tmdb_${string}`>;

/**
 * Every TMDB enrichment field of {@link StalkerVodInfo}. A `Record` over the
 * `tmdb_*` keys, so adding one to the interface fails to compile until it is
 * listed here: detail views re-normalize the selected item on every render,
 * and a field this list missed would vanish right after enrichment.
 */
const TMDB_ENRICHMENT_KEYS: Record<TmdbEnrichmentKey, true> = {
    tmdb_provider_info: true,
    tmdb_match_mode: true,
    tmdb_id: true,
    tmdb_certifications: true,
    tmdb_cast: true,
    tmdb_directors: true,
    tmdb_status: true,
    tmdb_backdrop: true,
    tmdb_show_poster: true,
    tmdb_logo: true,
    tmdb_trailer: true,
    tmdb_recommendations: true,
    tmdb_genres: true,
    tmdb_countries: true,
    tmdb_media_type: true,
    tmdb_supplied_release_date: true,
};

export function pickTmdbEnrichment(
    info: Partial<StalkerVodInfo>
): Partial<Pick<StalkerVodInfo, TmdbEnrichmentKey>> {
    const picked: Record<string, unknown> = {};
    for (const key of Object.keys(
        TMDB_ENRICHMENT_KEYS
    ) as TmdbEnrichmentKey[]) {
        if (info[key]) {
            picked[key] = info[key];
        }
    }
    return picked;
}
