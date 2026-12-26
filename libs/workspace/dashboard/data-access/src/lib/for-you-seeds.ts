import type { RecommendationCandidate } from './dashboard-recommendations.util';
import { ForYouList, forYouPickKey } from './for-you-lists.service';
import { ForYouSeed, forYouGenreKeys } from './for-you.util';

/** What TMDB recommends for one seed, in its order. */
export interface SeedAnswer {
    readonly candidates: RecommendationCandidate[];
    /** TMDB id → genre keys. */
    readonly genres: ReadonlyMap<number, readonly string[]>;
}

export function toAnswer(
    results: readonly { id: number; genre_ids?: number[] }[],
    candidates: RecommendationCandidate[]
): SeedAnswer {
    return {
        candidates,
        genres: new Map(
            results.map((result) => [
                result.id,
                forYouGenreKeys(result.genre_ids),
            ])
        ),
    };
}

/** The counted titles of one of the viewer's own lists as seeds. */
export function listSeeds(list: ForYouList): ForYouSeed[] {
    return list.titles
        .filter((pick) => !pick.off)
        .map((pick) => ({
            key: forYouPickKey(pick),
            title: pick.title,
            origin: 'picked',
            type: pick.mediaType === 'tv' ? 'series' : 'movie',
            posterUrl: pick.posterUrl,
            tmdbId: pick.tmdbId,
        }));
}
