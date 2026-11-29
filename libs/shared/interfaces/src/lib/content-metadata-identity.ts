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

export function normalizeXtreamPositiveInteger(value: unknown) {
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
    const releaseYear = normalizeXtreamPositiveInteger(patch?.releaseYear);
    return {
        tmdbId: normalizeXtreamPositiveInteger(patch?.tmdbId),
        releaseYear:
            releaseYear !== undefined && releaseYear <= 9999
                ? releaseYear
                : undefined,
    };
}
