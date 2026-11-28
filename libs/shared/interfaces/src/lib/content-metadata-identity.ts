/** Shared numeric identity rules for detail metadata and historical backup values. */
export function normalizeContentMetadataIdentity(patch: {
    tmdbId?: unknown;
    releaseYear?: unknown;
}): { tmdbId: number | undefined; releaseYear: number | undefined } {
    const id = Number(patch.tmdbId);
    const year = Number(patch.releaseYear);
    // Provider release years use the same 19xx/20xx range as extractYear.
    return {
        tmdbId: Number.isInteger(id) && id > 0 ? id : undefined,
        releaseYear:
            Number.isInteger(year) && year >= 1900 && year <= 2099
                ? year
                : undefined,
    };
}

function positiveInteger(value: unknown) {
    if (typeof value !== 'string' && typeof value !== 'number')
        return undefined;
    const normalized = String(value).trim();
    const id = Number(normalized);
    return /^\d+$/.test(normalized) && Number.isSafeInteger(id) && id > 0
        ? id
        : undefined;
}

/** Shared favorites retain valid historical years and omit zero placeholders. */
export function normalizeXtreamFavoriteIdentity(patch?: {
    tmdbId?: unknown;
    releaseYear?: unknown;
}) {
    const releaseYear = positiveInteger(patch?.releaseYear);
    return {
        tmdbId: positiveInteger(patch?.tmdbId),
        releaseYear:
            releaseYear !== undefined && releaseYear <= 9999
                ? releaseYear
                : undefined,
    };
}

export function normalizeXtreamFavoriteReleaseYear(value: unknown) {
    if (typeof value !== 'string' && typeof value !== 'number')
        return undefined;
    const text = String(value).trim();
    const year =
        text.match(/^\d{1,4}$/)?.[0] ??
        text.match(/^(\d{4})[-/]\d{1,2}(?:[-/]\d{1,2})?(?:$|[ T])/)?.[1] ??
        text.match(/^\d{1,2}[-/]\d{1,2}[-/](\d{4})(?:$|[ T])/)?.[1];
    return positiveInteger(year);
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
        tmdbId: [row.tmdb_id, row.tmdb].map(positiveInteger).find(Boolean),
        releaseYear: [
            row.year,
            row.release_year,
            row.releasedate,
            row.releaseDate,
        ]
            .map(normalizeXtreamFavoriteReleaseYear)
            .find(Boolean),
    };
}
