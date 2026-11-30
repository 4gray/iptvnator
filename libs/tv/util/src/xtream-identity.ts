import {
    normalizeXtreamCatalogFavoriteIdentity,
    normalizeXtreamExplicitReleaseYear,
    normalizeXtreamFavoriteReleaseYear,
    type FavoriteSnapshot,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { rows, text, type Media } from './index';

type XtreamFavoriteIdentity = Pick<FavoriteSnapshot, 'tmdbId' | 'releaseYear'>;
export type XtreamMovieDates = Required<XtreamFavoriteIdentity> & {
    streamId: string;
    years: readonly string[];
};

const normalizedHints = (hint?: XtreamFavoriteIdentity) =>
    xtreamFavoriteHints({ tmdb_id: hint?.tmdbId, year: hint?.releaseYear });

function releaseYear(value: unknown) {
    return normalizeXtreamFavoriteReleaseYear(value)
        ?.toString()
        .padStart(4, '0');
}

export function confirmsXtreamFavoriteIdentity(
    expected?: XtreamFavoriteIdentity,
    actual?: XtreamFavoriteIdentity
) {
    expected = normalizedHints(expected);
    actual = normalizedHints(actual);
    return (['tmdbId', 'releaseYear'] as const).every(
        (field) => !expected?.[field] || expected[field] === actual?.[field]
    );
}

/** Combine one compatible typed catalog row with fresh provider details. */
export function confirmsXtreamFavoriteEvidence(
    expected: XtreamFavoriteIdentity,
    catalog: XtreamFavoriteIdentity,
    details?: XtreamFavoriteIdentity
) {
    return confirmsXtreamFavoriteIdentity(expected, {
        tmdbId: catalog.tmdbId ?? details?.tmdbId,
        releaseYear: catalog.releaseYear ?? details?.releaseYear,
    });
}

export function savedXtreamFavoriteHints(item: Media) {
    const saved = (item.raw.localFavoriteHints ??
        item.raw.sharedFavoriteHints) as XtreamFavoriteIdentity | undefined;
    return saved ? normalizedHints(saved) : undefined;
}

export function keepsLocalXtreamCatalogYear(
    item: Media,
    current: XtreamFavoriteIdentity
) {
    return (
        item.kind === 'series' &&
        !!item.raw.localFavoriteHints &&
        !item.raw.sharedReference &&
        (xtreamId(item.raw.series_id) === item.providerId ||
            (!!current.tmdbId &&
                savedXtreamFavoriteHints(item)?.tmdbId === current.tmdbId))
    );
}

export function confirmsLocalXtreamMovieDetailYear(
    item: Media,
    details: Record<string, unknown>
) {
    const saved = savedXtreamFavoriteHints(item);
    return (
        item.kind === 'movie' &&
        !!item.raw.localFavoriteHints &&
        !item.raw.sharedFavoriteHints &&
        !!saved?.tmdbId &&
        confirmsXtreamFavoriteIdentity(saved, xtreamDetailHints(details)) &&
        xtreamCatalogMovieHints(item.raw).tmdbId === saved.tmdbId
    );
}

function xtreamMovieDetailIdentity(
    item: Media,
    details: Record<string, unknown>
) {
    const [movie] = rows([details.movie_data]);
    const [info] = rows([details.info]);
    const streamId = xtreamId(item.providerId);
    const suppliedIds = [
        movie?.stream_id ?? movie?.id,
        details.stream_id,
        info?.stream_id,
    ]
        .map(xtreamId)
        .filter((id) => id !== undefined);
    if (
        !streamId ||
        !suppliedIds.length ||
        suppliedIds.some((id) => id !== streamId)
    )
        return;

    let tmdbId: string | undefined;
    const years: string[] = [];
    for (const row of rows([details, movie, info])) {
        for (const value of [row.tmdb_id, row.tmdb]) {
            const id = xtreamId(value);
            if (!id) continue;
            if (tmdbId && tmdbId !== id) return;
            tmdbId = id;
        }
        for (const value of [
            row.release_year,
            row.year,
            row.releasedate,
            row.releaseDate,
        ]) {
            const year = releaseYear(value);
            if (year) years.push(year);
        }
    }
    return tmdbId ? { streamId, tmdbId, years } : undefined;
}

/** Keep an existing favorite year when one response corroborates both dates for the same movie. */
export function alignXtreamMovieFavoriteHints(
    item: Media,
    expected?: XtreamFavoriteIdentity,
    actual = xtreamMediaFavoriteHints(item)
) {
    if (
        item.kind !== 'movie' ||
        !actual.tmdbId ||
        (expected?.tmdbId && expected.tmdbId !== actual.tmdbId) ||
        !expected?.releaseYear ||
        !actual.releaseYear ||
        expected.releaseYear === actual.releaseYear
    )
        return actual;
    const [details] = rows([item.raw.details]);
    const proof = details && xtreamMovieDetailIdentity(item, details);
    return proof?.tmdbId === actual.tmdbId &&
        proof.years.includes(expected.releaseYear) &&
        proof.years.includes(actual.releaseYear)
        ? { ...actual, releaseYear: expected.releaseYear }
        : actual;
}

export function compatibleXtreamFavoriteHints(first: Media, second: Media) {
    const expected = xtreamMediaFavoriteHints(first);
    const actual = xtreamMediaFavoriteHints(second);
    if (!xtreamFavoriteIdentityConflicts(expected, actual)) return true;
    const streamId = xtreamId(first.providerId);
    return (
        first.kind === 'movie' &&
        second.kind === 'movie' &&
        first.sourceId === second.sourceId &&
        !!streamId &&
        streamId === xtreamId(second.providerId) &&
        (!xtreamFavoriteIdentityConflicts(
            expected,
            alignXtreamMovieFavoriteHints(second, expected, actual)
        ) ||
            !xtreamFavoriteIdentityConflicts(
                actual,
                alignXtreamMovieFavoriteHints(first, actual, expected)
            ))
    );
}

export function xtreamFavoriteSelectionConflicts(
    expected: XtreamFavoriteIdentity | undefined,
    item: Media
) {
    return xtreamFavoriteIdentityConflicts(
        expected,
        alignXtreamMovieFavoriteHints(item, expected)
    );
}

export function confirmedXtreamMovieDates(
    item: Media,
    details?: Record<string, unknown>
): XtreamMovieDates | undefined {
    if (item.kind !== 'movie' || !details) return;
    const saved = savedXtreamFavoriteHints(item);
    if (!saved?.releaseYear) return;
    const proof = xtreamMovieDetailIdentity(item, details);
    if (
        proof &&
        (!saved.tmdbId || proof.tmdbId === saved.tmdbId) &&
        proof.years.includes(saved.releaseYear)
    )
        return { ...proof, releaseYear: saved.releaseYear };
}

/** Accept alternate provider dates only when the same response confirms the saved identity. */
export function xtreamFavoriteMovieDateAliases(
    item: Media,
    details: Record<string, unknown>,
    cached?: Record<string, unknown>
) {
    const saved = savedXtreamFavoriteHints(item);
    if (item.kind !== 'movie' || !saved?.releaseYear) return;
    const aliases = new Set<unknown>();
    const catalogYear = xtreamCatalogMovieHints(item.raw).releaseYear;
    for (const response of [details, cached]) {
        if (!response) continue;
        const proof = confirmedXtreamMovieDates(item, response);
        if (!proof) continue;
        aliases.add(response);
        aliases.add(response.movie_data);
        aliases.add(response.info);
        if (
            response === details &&
            item.raw.localFavoriteHints &&
            !item.raw.sharedFavoriteHints &&
            catalogYear &&
            proof.years.includes(catalogYear)
        )
            aliases.add(item.raw);
    }
    return aliases;
}

function matchesOrdinaryXtreamMovieTmdb(
    item: Media,
    details: Record<string, unknown>,
    linkedSource: boolean
) {
    if (
        item.kind !== 'movie' ||
        savedXtreamFavoriteHints(item) ||
        (!linkedSource &&
            (item.raw.sharedFavoriteIncarnation ||
                item.raw.sharedFavoriteEditIncarnation))
    )
        return false;

    const catalog = xtreamCatalogMovieHints(item.raw);
    if (catalog.tmdbId)
        return catalog.tmdbId === xtreamDetailHints(details).tmdbId;
    const proof = xtreamMovieDetailIdentity(item, details);
    return (
        !!proof &&
        (!catalog.releaseYear || proof.years.includes(catalog.releaseYear))
    );
}

export function shouldCompareXtreamDetailReleaseYear(
    item: Media,
    details: Record<string, unknown>,
    linkedSource: boolean
) {
    return item.kind === 'series'
        ? !!savedXtreamFavoriteHints(item) &&
              !keepsLocalXtreamCatalogYear(item, xtreamDetailHints(details))
        : !matchesOrdinaryXtreamMovieTmdb(item, details, linkedSource);
}

export function xtreamMediaFavoriteHints(item: Media): XtreamFavoriteIdentity {
    const details = rows([item.raw.details])[0];
    const saved = savedXtreamFavoriteHints(item);
    const provider = rows([details?.info, details?.movie_data, details]).map(
        xtreamFavoriteHints
    );
    provider.push(
        item.kind === 'movie'
            ? xtreamCatalogMovieHints(item.raw)
            : xtreamFavoriteHints(item.raw)
    );
    const catalogYear =
        item.kind === 'series' && item.raw.series_id != null
            ? xtreamFavoriteHints(item.raw).releaseYear
            : undefined;
    return {
        tmdbId: saved?.tmdbId ?? provider.find((hint) => hint.tmdbId)?.tmdbId,
        releaseYear:
            saved?.releaseYear ??
            catalogYear ??
            provider.find((hint) => hint.releaseYear)?.releaseYear ??
            (item.kind === 'movie' ? undefined : releaseYear(item.year)),
    };
}

export function confirmXtreamFavoriteDetails(
    item: Media,
    details: Record<string, unknown>
): boolean {
    if (
        savedXtreamFavoriteHints(item)?.tmdbId &&
        confirmedXtreamMovieDates(item, details)
    )
        return true;
    const expected = xtreamMediaFavoriteHints(item);
    const observed = rows([details, details.movie_data, details.info]).map(
        xtreamFavoriteHints
    );
    // A year alone cannot distinguish conflicting same-ID catalog rows.
    return (
        !!expected.tmdbId &&
        (['tmdbId', 'releaseYear'] as const).every(
            (field) =>
                !expected[field] ||
                observed.some((row) => row[field] === expected[field])
        )
    );
}

export function xtreamDetailHints(details: Record<string, unknown>) {
    const hints = rows([details, details.movie_data, details.info]).map(
        xtreamFavoriteHints
    );
    return {
        tmdbId: hints.find((hint) => hint.tmdbId)?.tmdbId,
        releaseYear: hints.find((hint) => hint.releaseYear)?.releaseYear,
    };
}

export function xtreamFavoriteIdentityConflicts(
    first?: XtreamFavoriteIdentity,
    second?: XtreamFavoriteIdentity
) {
    first = normalizedHints(first);
    second = normalizedHints(second);
    return (['tmdbId', 'releaseYear'] as const).some(
        (field) =>
            first?.[field] && second?.[field] && first[field] !== second[field]
    );
}

export function xtreamId(value: unknown) {
    const id = text(value).trim().replace(/^0+/, '');
    return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
        ? id
        : undefined;
}

export function xtreamFavoriteHints(row: Record<string, unknown>) {
    const { tmdbId, releaseYear } = normalizeXtreamCatalogFavoriteIdentity(row);
    return {
        tmdbId: tmdbId?.toString(),
        releaseYear: releaseYear?.toString().padStart(4, '0'),
    };
}

/** A movie catalog date is useful for display. Identity needs an explicit year. */
export function xtreamCatalogMovieHints(
    row: Record<string, unknown>,
    dates?: XtreamMovieDates
) {
    const catalogYear =
        normalizeXtreamFavoriteReleaseYear(row.release_year) === undefined
            ? row.year
            : row.release_year;
    const hints = xtreamFavoriteHints({
        tmdb_id: row.tmdb_id,
        tmdb: row.tmdb,
        release_year: normalizeXtreamExplicitReleaseYear(catalogYear),
    });
    if (
        dates &&
        xtreamId(row.stream_id ?? row.id) === dates.streamId &&
        (!hints.tmdbId || hints.tmdbId === dates.tmdbId) &&
        hints.releaseYear &&
        dates.years.includes(hints.releaseYear)
    )
        hints.releaseYear = dates.releaseYear;
    return hints;
}
