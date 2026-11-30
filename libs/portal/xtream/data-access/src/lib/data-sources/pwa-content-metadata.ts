import {
    normalizeContentMetadataPatch,
    type ContentMetadataPatch,
} from '@iptvnator/shared/interfaces';
import {
    normalizeXtreamCatalogFavoriteIdentity,
    normalizeXtreamFavoriteIdentity,
    normalizeXtreamFavoriteReleaseYear,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    collectionHasAlternateCatalogYear,
    collectionSnapshotMatchesContent,
    collectionKey,
    cachedContentIdentity,
    itemCollectionKey,
    mergeCollectionItem,
    normalizeCollectionIdentity,
    type CollectionIdentity,
    type CollectionKey,
} from './pwa-collection-identity';
import type { PwaCollectionStorage } from './pwa-collection-storage';
import {
    XTREAM_CONTENT_TYPES,
    type XtreamContentItem,
} from './xtream-data-source.interface';
import {
    CATALOG_YEAR_FROM_ALIAS,
    type XtreamCachedContentItem,
} from './pwa-cached-content';
import { rememberColdFavoriteMetadata } from './pwa-cold-favorite';

/** Catalog-only lookup keeps the original type order and prefers fully confirmed duplicates. */
export function findPwaCachedContent(
    cache: ReadonlyMap<string, readonly XtreamCachedContentItem[]>,
    playlistId: string,
    xtreamId: number,
    types: readonly ('live' | 'movie' | 'series')[],
    identity?: ContentMetadataPatch,
    accept?: (item: XtreamContentItem) => boolean
): XtreamContentItem | null {
    const expected = {
        tmdb_id: identity?.tmdbId,
        release_year: identity?.releaseYear,
    };
    for (const type of types) {
        let compatible: XtreamContentItem | null = null;
        for (const item of cache.get(`${playlistId}-${type}-content`) ?? []) {
            if (cachedContentIdentity(item, type) !== xtreamId) continue;
            const candidate = item as XtreamContentItem;
            if (accept && !accept(candidate)) continue;
            if (collectionSnapshotMatchesContent(expected, candidate))
                return candidate;
            if (
                !compatible &&
                collectionSnapshotMatchesContent(expected, candidate, true)
            )
                compatible = candidate;
        }
        if (compatible) return compatible;
    }
    return null;
}

/** Provider rows are normalized only when a catalog is fetched or saved. */
export function normalizePwaCatalogContent(
    items: readonly XtreamCachedContentItem[],
    type: 'live' | 'movie' | 'series'
): XtreamContentItem[] {
    return items.map((item) => {
        const xtreamId = cachedContentIdentity(item, type);
        const title = item.title ?? item.name ?? item.stream_display_name ?? '';
        const { tmdbId, releaseYear } =
            normalizeXtreamCatalogFavoriteIdentity(item);
        const posterUrl =
            item.poster_url ??
            item.stream_icon ??
            item.cover ??
            item.cover_big ??
            item.movie_image ??
            item.poster ??
            '';

        return {
            ...item,
            tmdb_id: tmdbId,
            release_year: releaseYear,
            [CATALOG_YEAR_FROM_ALIAS]:
                releaseYear !== undefined &&
                normalizeXtreamFavoriteReleaseYear(item.release_year) ===
                    undefined,
            added: item.added ?? item.last_modified ?? '',
            category_id: item.category_id ?? '',
            id: xtreamId,
            name: item.name ?? title,
            poster_url: posterUrl,
            rating: String(item.rating ?? ''),
            title,
            type,
            xtream_id: xtreamId,
        } as XtreamContentItem;
    });
}

/** Cache enrichment loads alongside detail metadata and explicit Favorite writes. */
export function enrichPwaCatalogCache(
    cache: Map<string, XtreamCachedContentItem[]>,
    playlistId: string,
    key: CollectionKey,
    patch: ContentMetadataPatch,
    firstFavorite = false
): void {
    for (const type of XTREAM_CONTENT_TYPES) {
        const cacheKey = `${playlistId}-${type}-content`;
        const content = cache.get(cacheKey);
        if (content) {
            const matching = (item: XtreamCachedContentItem) =>
                collectionKey({
                    id: cachedContentIdentity(item, type),
                    type,
                }) === key;
            const sameTitle =
                firstFavorite &&
                patch.tmdbId !== undefined &&
                !content.some((item) => {
                    if (!matching(item)) return false;
                    const { tmdbId } = normalizeXtreamFavoriteIdentity({
                        tmdbId: item.tmdb_id,
                    });
                    return tmdbId !== undefined && tmdbId !== patch.tmdbId;
                });
            cache.set(
                cacheKey,
                content.map((item) =>
                    matching(item)
                        ? enrichPwaCatalogMetadata(
                              item as XtreamContentItem,
                              patch,
                              sameTitle
                          )
                        : item
                )
            );
        }
    }
}

/** Detail-only module: catalog evidence and each saved identity retain separate ownership. */
export function enrichPwaContentMetadata(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    current: XtreamContentItem | undefined,
    patch: ContentMetadataPatch
): XtreamContentItem | undefined {
    const normalized = normalizeContentMetadataPatch(patch);
    if (!normalized) return current;
    if (!current) {
        rememberColdFavoriteMetadata(storage, playlistId, key, normalized);
        enrichColdRecent(storage, playlistId, key, normalized);
        return undefined;
    }
    const enriched = enrichPwaCatalogMetadata(current, normalized);
    if (enriched === current) return current;
    const merge = (saved: XtreamContentItem) =>
        mergeCollectionItem(
            saved,
            enriched,
            collectionHasAlternateCatalogYear(saved, enriched) &&
                storage.hasCurrentCatalogEvidence(playlistId, key, saved)
        );
    const allSnapshots = storage.getCollectionItemsFromStorage();
    const snapshots = allSnapshots[playlistId] ?? {};
    const updated = { ...snapshots };
    for (const [storedKey, saved] of Object.entries(snapshots)) {
        if (itemCollectionKey(saved) === key) updated[storedKey] = merge(saved);
    }
    // These are enrichment/cache writes; quota must not destroy readable collections.
    try {
        storage.saveCollectionItemsToStorage({
            ...allSnapshots,
            [playlistId]: updated,
        });
    } catch {
        /* optional cache */
    }

    const allRecent = storage.getRecentItemsFromStorage();
    const recent = allRecent[playlistId];
    if (recent) {
        storage.saveRecentItemsToStorage(
            {
                ...allRecent,
                [playlistId]: recent.map((entry) => {
                    const saved =
                        entry.collectionItem ?? snapshots[String(entry.id)];
                    if (
                        entry.id !== key &&
                        (!saved || itemCollectionKey(saved) !== key)
                    )
                        return entry;
                    const resolved = saved ? merge(saved) : enriched;
                    return {
                        ...entry,
                        ...(entry.collectionItem
                            ? { collectionItem: resolved }
                            : {}),
                        ...(resolved.backdrop_url && !entry.backdropUrl
                            ? { backdropUrl: resolved.backdrop_url }
                            : {}),
                    };
                }),
            },
            { userEdit: false }
        );
    }
    return enriched;
}

/** Duplicate provider IDs can have distinct category rows; fill metadata in each row. */
export function enrichPwaCatalogMetadata(
    current: XtreamContentItem & CollectionIdentity,
    patch: ContentMetadataPatch,
    allowCatalogYear = false
): XtreamContentItem & CollectionIdentity {
    const normalized = normalizeContentMetadataPatch(patch);
    if (!normalized) return current;
    const detail = {
        tmdb_id: normalized.tmdbId,
        release_year: normalized.releaseYear,
    };
    const confirmsCatalogAlias =
        allowCatalogYear && collectionHasAlternateCatalogYear(detail, current);
    if (
        !confirmsCatalogAlias &&
        !collectionSnapshotMatchesContent(current, detail, true)
    )
        return current;
    const known = normalizeCollectionIdentity(current);
    return {
        ...current,
        tmdb_id: known.tmdb_id ?? normalized.tmdbId,
        release_year: confirmsCatalogAlias
            ? normalized.releaseYear
            : (known.release_year ?? normalized.releaseYear),
        [CATALOG_YEAR_FROM_ALIAS]:
            !confirmsCatalogAlias && current[CATALOG_YEAR_FROM_ALIAS],
        original_title: current.original_title || normalized.originalTitle,
        backdrop_url: current.backdrop_url || normalized.backdropUrl,
    };
}

/** Cold detail evidence belongs to Recent, never to another retained favorite. */
function enrichColdRecent(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    patch: ContentMetadataPatch
): void {
    const allRecent = storage.getRecentItemsFromStorage();
    const snapshots = storage.getCollectionItemsFromStorage()[playlistId] ?? {};
    const identity = { tmdb_id: patch.tmdbId, release_year: patch.releaseYear };
    const recent = allRecent[playlistId];
    if (!recent) return;
    storage.saveRecentItemsToStorage(
        {
            ...allRecent,
            [playlistId]: recent.map((entry) => {
                const saved =
                    entry.collectionItem ?? snapshots[String(entry.id)];
                if (
                    !saved ||
                    itemCollectionKey(saved) !== key ||
                    !collectionSnapshotMatchesContent(saved, identity, true)
                )
                    return entry;
                const known = normalizeCollectionIdentity(saved);
                return {
                    ...entry,
                    collectionItem: {
                        ...saved,
                        tmdb_id: known.tmdb_id ?? patch.tmdbId,
                        release_year: known.release_year ?? patch.releaseYear,
                        original_title:
                            saved.original_title || patch.originalTitle,
                        backdrop_url: saved.backdrop_url || patch.backdropUrl,
                    },
                };
            }),
        },
        { userEdit: false }
    );
}
