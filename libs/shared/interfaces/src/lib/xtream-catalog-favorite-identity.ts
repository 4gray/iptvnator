import { normalizeXtreamPositiveInteger } from './content-metadata-identity';

const EXPLICIT_RELEASE_YEAR = /^\d{1,4}$/;

/** A date in the catalog's release_year field remains a hint. */
export function normalizeXtreamExplicitReleaseYear(value: unknown) {
    if (typeof value !== 'string' && typeof value !== 'number')
        return undefined;
    const year = String(value).trim();
    return EXPLICIT_RELEASE_YEAR.test(year)
        ? normalizeXtreamPositiveInteger(year)
        : undefined;
}

export function normalizeXtreamFavoriteReleaseYear(value: unknown) {
    if (typeof value !== 'string' && typeof value !== 'number')
        return undefined;
    const text = String(value).trim();
    const year =
        text.match(EXPLICIT_RELEASE_YEAR)?.[0] ??
        text.match(/^(\d{4})[-/]\d{1,2}(?:[-/]\d{1,2})?(?:$|[ T])/)?.[1] ??
        text.match(/^\d{1,2}[-/]\d{1,2}[-/](\d{4})(?:$|[ T])/)?.[1];
    return normalizeXtreamPositiveInteger(year);
}

export function normalizeXtreamCatalogFavoriteIdentity(row: {
    tmdb_id?: unknown;
    tmdb?: unknown;
    year?: unknown;
    release_year?: unknown;
    releasedate?: unknown;
    releaseDate?: unknown;
}) {
    return {
        tmdbId: [row.tmdb_id, row.tmdb]
            .map(normalizeXtreamPositiveInteger)
            .find(Boolean),
        releaseYear: [
            row.release_year,
            row.year,
            row.releasedate,
            row.releaseDate,
        ]
            .map(normalizeXtreamFavoriteReleaseYear)
            .find(Boolean),
    };
}
