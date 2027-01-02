import type {
    XtreamSerieDetails,
    XtreamSerieEpisode,
    XtreamSerieEpisodeInfo,
} from '@iptvnator/shared/interfaces';

/** Optional `info` fields the series page reads as text. */
const EPISODE_INFO_TEXT_FIELDS = [
    'releasedate',
    'plot',
    'duration',
    'movie_image',
] as const satisfies readonly (keyof XtreamSerieEpisodeInfo)[];

/**
 * Gives the episodes of a `get_series_info` response the text fields their
 * type promises. Some panels send numbers, `[]` or `{}` instead, and a text
 * method called on one of those stops the page's render pass part-way: the
 * rows after it stay blank until later passes get past it (#2972). Strings
 * are left exactly as sent.
 */
export function normalizeXtreamSeriesEpisodes(
    details: XtreamSerieDetails
): XtreamSerieDetails {
    const seasons: unknown = details?.episodes;
    if (!seasons || typeof seasons !== 'object') {
        return details;
    }
    for (const episodes of Object.values(seasons)) {
        for (const episode of Array.isArray(episodes) ? episodes : []) {
            if (episode && typeof episode === 'object') {
                normalizeEpisode(episode);
            }
        }
    }
    return details;
}

/** In place: the response was just parsed and nothing else holds it yet. */
function normalizeEpisode(episode: XtreamSerieEpisode): void {
    episode.title = asText(episode.title);
    const info = episode.info;
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
        return;
    }
    for (const field of EPISODE_INFO_TEXT_FIELDS) {
        const value: unknown = info[field];
        if (value === undefined || typeof value === 'string') {
            continue;
        }
        // A bare number names no calendar day: as text it would read as one.
        info[field] = field === 'releasedate' ? '' : asText(value);
    }
}

function asText(value: unknown): string {
    if (typeof value === 'string') return value;
    return typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : '';
}
