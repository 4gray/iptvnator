import {
    normalizeContentMetadataPatch,
    type ContentMetadataPatch,
} from '@iptvnator/shared/interfaces';
import {
    normalizeXtreamCatalogFavoriteIdentity,
    normalizeXtreamFavoriteReleaseYear,
} from '@iptvnator/shared/interfaces/favorites-sync';
import {
    collectionMatchRank,
    collectionSnapshotMatchesContent,
    collectionKey,
    hasOnlyCatalogReleaseYear,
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
    cachedContentIdentity,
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
        let bestRank = 0;
        let conflicting = false;
        for (const item of cache.get(`${playlistId}-${type}-content`) ?? []) {
            if (cachedContentIdentity(item, type) !== xtreamId) continue;
            const candidate = item as XtreamContentItem;
            if (accept && !accept(candidate)) continue;
            if (collectionSnapshotMatchesContent(expected, candidate))
                return candidate;
            const rank = collectionMatchRank(expected, candidate);
            if (rank === 0) conflicting = true;
            if (rank > bestRank) {
                compatible = candidate;
                bestRank = rank;
            }
        }
        if (
            compatible &&
            (!conflicting ||
                !hasOnlyCatalogReleaseYear(compatible) ||
                (expected.tmdb_id != null &&
                    compatible.tmdb_id === expected.tmdb_id &&
                    compatible.catalog_release_year === expected.release_year))
        )
            return compatible;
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
        const explicitYear = normalizeXtreamFavoriteReleaseYear(
            item.release_year
        );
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
            release_year: explicitYear,
            catalog_release_year:
                explicitYear === undefined ? releaseYear : undefined,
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
    options: { selected?: XtreamContentItem; forNewFavorite?: boolean }
): XtreamContentItem | undefined {
    const { selected, forNewFavorite } = options;
    let enrichedSelected = selected;
    for (const type of XTREAM_CONTENT_TYPES) {
        const cacheKey = `${playlistId}-${type}-content`;
        const content = cache.get(cacheKey);
        if (content) {
            const matching = (item: XtreamCachedContentItem) =>
                collectionKey({
                    id: cachedContentIdentity(item, type),
                    type,
                }) === key;
            const expected = {
                tmdb_id: patch.tmdbId,
                release_year: patch.releaseYear,
            };
            const hasCompetingIdentity = content.some(
                (item) =>
                    matching(item) &&
                    !collectionSnapshotMatchesContent(
                        expected,
                        item as XtreamContentItem,
                        true
                    )
            );
            const sameTmdb =
                forNewFavorite &&
                hasCompetingIdentity &&
                expected.tmdb_id !== undefined
                    ? content.filter(
                          (item) =>
                              matching(item) &&
                              item.tmdb_id === expected.tmdb_id
                      )
                    : [];
            const verifiedFavoriteRow =
                sameTmdb.length === 1 ? sameTmdb[0] : undefined;
            cache.set(
                cacheKey,
                content.map((item) => {
                    if (!matching(item)) return item;
                    const exactCatalogMatch =
                        expected.tmdb_id !== undefined &&
                        item.tmdb_id === expected.tmdb_id &&
                        expected.release_year !== undefined &&
                        item.catalog_release_year === expected.release_year;
                    const enriched = enrichPwaCatalogMetadata(
                        item as XtreamContentItem,
                        patch,
                        !hasCompetingIdentity ||
                            exactCatalogMatch ||
                            item === verifiedFavoriteRow
                    );
                    if (item === selected) enrichedSelected = enriched;
                    return enriched;
                })
            );
        }
    }
    return enrichedSelected;
}

/** Detail-only module: catalog evidence and each saved identity retain separate ownership. */
export function enrichPwaContentMetadata(
    storage: PwaCollectionStorage,
    cache: Map<string, XtreamCachedContentItem[]>,
    playlistId: string,
    key: CollectionKey,
    current: XtreamContentItem | undefined,
    patch: ContentMetadataPatch
): void {
    const normalized = normalizeContentMetadataPatch(patch);
    if (!normalized) return;
    if (!current) {
        rememberColdFavoriteMetadata(storage, playlistId, key, normalized);
        enrichColdRecent(storage, playlistId, key, normalized);
        return;
    }
    const enriched = enrichPwaCatalogCache(cache, playlistId, key, normalized, {
        selected: current,
    });
    if (!enriched || enriched === current) return;
    const merge = (saved: XtreamContentItem) =>
        mergeCollectionItem(
            saved,
            enriched,
            hasOnlyCatalogReleaseYear(enriched) &&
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
    if (
        !collectionSnapshotMatchesContent(current, detail, true) ||
        (!allowCatalogYear &&
            hasOnlyCatalogReleaseYear(current) &&
            normalized.releaseYear !== undefined)
    )
        return current;
    const known = normalizeCollectionIdentity(current);
    return {
        ...current,
        tmdb_id: known.tmdb_id ?? normalized.tmdbId,
        release_year: known.release_year ?? normalized.releaseYear,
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
