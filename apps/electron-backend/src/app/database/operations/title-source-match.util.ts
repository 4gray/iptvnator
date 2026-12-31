import {
    normalizeTitleKeys,
    titleYearsCompatible,
    type VodSourceCandidateRow,
} from '@iptvnator/shared/interfaces';

/**
 * "Is this row the film being viewed": the one answer for every kind of
 * source that `DB_FIND_TITLE_SOURCES` reads.
 */

export interface WantedFilm {
    readonly keys: ReturnType<typeof normalizeTitleKeys>;
    /** The known release year, or the year the title is tagged with. */
    readonly year: number | null;
    /** As `year`, without a trailing number that may belong to the name. */
    readonly certainYear: number | null;
}

export interface ConfirmedFilm {
    readonly confidence: VodSourceCandidateRow['matchConfidence'];
    readonly year: number | null;
}

/**
 * A year written in brackets — "Dune (1984)", the commonest catalog form.
 *
 * `normalizeTitleKeys` strips bracketed segments wholesale, because they
 * usually hold quality and language tags. A year written that way therefore
 * survives in neither key, and both Dunes normalize to exactly "dune" — which
 * the exact tier accepts without ever consulting the year, so failover could
 * switch the user to the other film entirely.
 */
function bracketedYear(title: string): number | null {
    const match = title.match(/[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/);
    return match ? Number(match[1]) : null;
}

/** Null when nothing of the title is left to search by. */
export function wantedFilm(
    title: string,
    year: number | null | undefined
): WantedFilm | null {
    const keys = normalizeTitleKeys(title);
    if (!keys.base) {
        return null;
    }
    const tagged = bracketedYear(title);
    return {
        keys,
        year: year ?? keys.trailingYear ?? tagged,
        certainYear: year ?? tagged,
    };
}

/**
 * Null when `title` names another film. `statedYear` is the release year the
 * source gives in a field of its own, where it has one.
 */
export function confirmSameFilm(
    wanted: WantedFilm,
    title: string,
    statedYear: number | null = null
): ConfirmedFilm | null {
    const keys = normalizeTitleKeys(title);
    const tagged = bracketedYear(title);
    const titleYear = keys.trailingYear ?? tagged;
    const year = titleYear ?? statedYear;

    // Two films share a title far too often for the year to be optional, and
    // it applies to BOTH tiers: "Dune (1984)" normalizes to exactly the same
    // string as "Dune", so an exact match says nothing about which film it
    // is. When each side states a year and they disagree, it is not the same
    // movie. An unknown year still never blocks.
    //
    // The exact tier leaves a trailing number out, though. Reaching it means
    // both titles are the same string, so any trailing four digits belong to
    // both — and comparing a number that is part of the NAME against a
    // release year from metadata rejects the very copy it was meant to
    // confirm: "Blade Runner 2049" against a stated 2017 vanishes the moment
    // enrichment lands. Brackets are never part of a name, so that form still
    // decides.
    if (
        keys.exact !== '' &&
        keys.exact === wanted.keys.exact &&
        titleYearsCompatible(tagged, wanted.year) &&
        titleYearsCompatible(statedYear, wanted.certainYear)
    ) {
        return { confidence: 'exact', year };
    }

    return keys.base === wanted.keys.base &&
        titleYearsCompatible(titleYear, wanted.year) &&
        titleYearsCompatible(statedYear, wanted.year)
        ? { confidence: 'fuzzy', year }
        : null;
}

/**
 * The release year one name of a row states about the row as a whole, for
 * checking its `other` name. A trailing number that both names carry belongs
 * to the film's name ("Blade Runner 2049"), not to its release.
 */
export function yearFromOtherName(name: string, other: string): number | null {
    const trailing = normalizeTitleKeys(name).trailingYear;
    return (
        bracketedYear(name) ??
        (trailing === normalizeTitleKeys(other).trailingYear ? null : trailing)
    );
}
