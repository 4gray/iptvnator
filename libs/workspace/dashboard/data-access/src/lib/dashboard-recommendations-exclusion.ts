import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import {
    ExclusionIndex,
    trustedReleaseYear,
} from './dashboard-recommendations.util';
import {
    DashboardTmdbLookupItem,
    buildDashboardTmdbAttempts,
} from './dashboard-tmdb-lookup.util';

/**
 * What the user has already watched or favorited, keyed the way a
 * recommendation will be looked up.
 *
 * An activity row is indexed under more than its display title,
 * because two things about it can disagree with TMDB:
 *
 * - its TYPE is a routing verdict, not a media type. A Stalker
 *   embedded-VOD series routes into the VOD section and is stored as
 *   `'movie'`, while TMDB knows it as a show — so the show's
 *   recommendation would look up `series:` and sail past a
 *   `movie:`-only entry. The lookup builder already resolves the
 *   media type the detail view enriched under; that verdict is
 *   indexed alongside the routing one.
 * - its TITLE may be the original-language one (`info.o_name`) while
 *   the app requests TMDB in another language, so the candidate
 *   carries a translated title and no shared key.
 *
 * Only the PRIMARY attempt is indexed. The builder's second attempt
 * is a fallback guess for rows that state nothing, and indexing it
 * would let a watched film exclude the same-named show.
 */
export function buildExclusionIndex(
    items: Iterable<DashboardTmdbLookupItem>
): ExclusionIndex {
    const exact = new Map<string, (number | null)[]>();
    const baseYears = new Map<string, number[]>();

    const addTitle = (
        type: 'movie' | 'series',
        title: string | undefined,
        year: number | null
    ): void => {
        const keys = normalizeTitleKeys(title);
        if (!keys.exact) {
            return;
        }
        const exactKey = `${type}:${keys.exact}`;
        exact.set(exactKey, [...(exact.get(exactKey) ?? []), year]);
        // Providers routinely store titles with a trailing release
        // year ("Inception 2010") whose exact key can never equal the
        // canonical TMDB title. Record the base + year so the merge
        // can exclude the canonical form when the years agree.
        if (keys.trailingYear !== null) {
            const baseKey = `${type}:${keys.base}`;
            baseYears.set(baseKey, [
                ...(baseYears.get(baseKey) ?? []),
                keys.trailingYear,
            ]);
        }
    };

    const add = (item: DashboardTmdbLookupItem): void => {
        if (item.type !== 'movie' && item.type !== 'series') {
            return;
        }
        // Only a year the row STATES in a metadata field gates the
        // exact tier, so a watched 1954 "Godzilla" cannot exclude the
        // 2014 one — while "Blade Runner 2049", whose year is part of
        // the name, still excludes itself. `null` keeps the
        // conservative behaviour for rows that state no year.
        const year = trustedReleaseYear(item);
        const [primary] = buildDashboardTmdbAttempts(item);
        // The resolved media type REPLACES the routing one rather
        // than joining it: a Stalker embedded-VOD series routes as
        // 'movie' on positive series evidence, and keeping that key
        // would make the watched show exclude an unrelated film of
        // the same name. Rows the builder cannot classify at all keep
        // their routing type, which is then the only thing known.
        const type = primary
            ? primary.mediaType === 'tv'
                ? 'series'
                : 'movie'
            : item.type;

        addTitle(type, item.title, year);
        if (primary) {
            addTitle(type, primary.title, year);
            addTitle(type, primary.originalTitle, year);
        }
    };

    for (const item of items) {
        add(item);
    }
    return { exact, baseYears };
}
