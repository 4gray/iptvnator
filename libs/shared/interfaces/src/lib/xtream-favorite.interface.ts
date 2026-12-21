/** Catalog membership is separate from whether a stream can currently play. */
export type XtreamFavoriteCatalogStatus = 'present' | 'missing' | 'unknown';

export interface XtreamFavoriteSnapshot {
    title: string;
    posterUrl?: string | null;
    backdropUrl?: string | null;
    tmdbId?: number | null;
    releaseYear?: number | null;
    originalTitle?: string | null;
    /** Availability evidence, retained through backup and deferred restore. */
    catalogStatus?: XtreamFavoriteCatalogStatus;
    catalogMissingReason?: 'absent' | 'identity_conflict';
}

/** Numeric references are legacy catalog row IDs, never provider IDs. */
export type XtreamFavoriteRemovalRef = number | { favoriteId: number };

export const XTREAM_FAVORITE_IDENTITY_CONFLICT =
    'XTREAM_FAVORITE_IDENTITY_CONFLICT';

export function isCatalogUnavailable(item: {
    catalogStatus?: XtreamFavoriteCatalogStatus;
}): boolean {
    return item.catalogStatus === 'missing' || item.catalogStatus === 'unknown';
}
