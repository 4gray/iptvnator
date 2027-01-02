import { extractSeasonFromTitle } from '@iptvnator/shared/interfaces';
import { hasSeasonRangeInTitle } from '@iptvnator/shared/interfaces/season-range';
import { tmdbPosterUrl } from './tmdb-config';
import { TmdbTvDetails } from './tmdb.types';

const LIST_SEPARATOR = /[,&+/]|\s(?:and|и|und|y|et)\s/iu;
/** "1, 2", "1 & 2", "1 и 2": numbers listed beside one season word */
const NUMBER_LIST = /\d\s*(?:[,&+/]|\s(?:and|и|und|y|et)\s)\s*\d/iu;

/**
 * The one season a provider entry stands for, read from its raw titles, or
 * `null` when the entry covers the whole show: no marker, a range
 * ("1-3 сезон"), a list ("Season 1 & 2"), or title fields naming different
 * seasons.
 */
function singleSeasonInTitles(
    titles: readonly (string | null | undefined)[]
): number | null {
    if (
        titles.some(
            (title) =>
                hasSeasonRangeInTitle(title) || NUMBER_LIST.test(title ?? '')
        )
    ) {
        return null;
    }
    const seasons = new Set(
        titles
            .flatMap((title) => (title ?? '').split(LIST_SEPARATOR))
            .map(extractSeasonFromTitle)
            .filter((season): season is number => season !== null)
    );
    return seasons.size === 1 ? [...seasons][0] : null;
}

export interface SeriesPosterChoice {
    poster: string;
    /** The show poster, set only when `poster` stands for one season. */
    showPoster?: string;
}

/**
 * Poster of a series entry. TMDB's show poster is often one season's art and
 * differs by language, so an entry that names one season ("Show (4 season)")
 * takes that season's TMDB poster, then the provider's own cover, and the
 * show poster last. Every other entry keeps the show poster first.
 */
export function pickSeriesPoster(
    details: TmdbTvDetails,
    providerPoster: string,
    titles: readonly (string | null | undefined)[]
): SeriesPosterChoice {
    const showPoster = tmdbPosterUrl(details.poster_path);
    const season = singleSeasonInTitles(titles);
    if (season === null) {
        return { poster: showPoster ?? providerPoster };
    }
    const seasonPoster = tmdbPosterUrl(
        details.seasons?.find((entry) => entry.season_number === season)
            ?.poster_path
    );
    const poster =
        seasonPoster || (providerPoster?.trim() ? providerPoster : showPoster);
    return {
        poster: poster ?? providerPoster,
        ...(showPoster && poster !== showPoster ? { showPoster } : {}),
    };
}
