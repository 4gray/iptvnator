import { pickAggregateRole } from './tmdb-aggregate-role';
import { pickTmdbLogo } from './tmdb-logo';
import { TmdbDetails, TmdbTvDetails } from './tmdb.types';

/**
 * Trims a details payload before it is cached.
 *
 * `aggregate_credits` spans a show's whole run: a crew list that can reach
 * into the thousands, plus every cast member carrying one `roles[]` entry
 * per character they ever played. Caching that verbatim grows
 * `tmdb_metadata` (and the PWA's in-memory map) by orders of magnitude for
 * data nothing reads.
 *
 * What goes is chosen so that a merge over the trimmed payload produces
 * exactly what a merge over the full one would:
 *
 * - the whole cast stays, ids included. It is the only record of who was
 *   in the show before the newest season, so dropping the tail would make
 *   a returning actor read as a new arrival on the cached path — the
 *   displayed cast would then differ between the first render and every
 *   later one.
 * - `roles[]` keeps only the entry the merge itself would pick — the
 *   named character with the most episodes, chosen by the very same
 *   function, so the two can never drift apart.
 * - `crew` goes entirely: series credits come from `created_by`, so
 *   nothing reads it.
 *
 * Everything else is passed through untouched — payloads still hold
 * whatever a later phase might want without a refetch.
 */
export function trimDetailsForCache(source: TmdbDetails): TmdbDetails {
    const details = trimImages(source);
    const aggregate = (details as TmdbTvDetails).aggregate_credits;
    if (!aggregate) {
        return details;
    }

    const cast = (aggregate.cast ?? []).map((member) => {
        const roles = member.roles ?? [];
        if (roles.length <= 1) {
            return member;
        }
        // The merge's own choice, not a second one that could differ
        const main = pickAggregateRole(member);
        return { ...member, roles: main ? [main] : [] };
    });

    return { ...details, aggregate_credits: { cast } } as TmdbDetails;
}

/**
 * Of the appended images only the logo the page shows is read: the poster
 * and backdrop lists (dozens of entries each) and the other logos go. The
 * key is always written, so a row reads as fetched with images even when
 * the answer carried none.
 */
function trimImages(details: TmdbDetails): TmdbDetails {
    const logo = pickTmdbLogo(details);
    return { ...details, images: { logos: logo ? [logo] : [] } };
}
