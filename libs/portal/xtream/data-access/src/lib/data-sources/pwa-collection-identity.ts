import { normalizeXtreamFavoriteIdentity } from '@iptvnator/shared/interfaces';
import {
    TypedXtreamCollectionRef,
    XTREAM_CONTENT_TYPES,
    XtreamContentItem,
} from './xtream-data-source.interface';

const CONFIRMED_MATCH = 8;
const CONFIRMED_CATALOG_DATE_MATCH = 7;

export type CollectionKey = number | string;

export interface StoredRecentItem {
    readonly id: CollectionKey;
    readonly viewedAt: string;
    readonly backdropUrl?: string;
    readonly collectionItem?: XtreamContentItem;
}

export function typedCollectionRef(
    value: unknown
): TypedXtreamCollectionRef | null {
    if (typeof value === 'string') {
        const [type, id, extra] = value.split(':');
        return extra === undefined && id !== undefined
            ? typedCollectionRef({ type, id: Number(id) })
            : null;
    }
    if (!value || typeof value !== 'object') return null;
    const ref = value as Partial<TypedXtreamCollectionRef>;
    return ref.type !== undefined &&
        typeof ref.id === 'number' &&
        XTREAM_CONTENT_TYPES.includes(ref.type) &&
        Number.isSafeInteger(ref.id) &&
        ref.id > 0
        ? { type: ref.type, id: ref.id }
        : null;
}

export function collectionKey(value: unknown): CollectionKey | null {
    const typed = typedCollectionRef(value);
    if (typed) return `${typed.type}:${typed.id}`;
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function itemCollectionKey(
    item: XtreamContentItem
): CollectionKey | null {
    return item ? collectionKey({ id: item.xtream_id, type: item.type }) : null;
}

export function normalizeFavoriteStorage(
    value: unknown
): Record<string, CollectionKey[]> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const normalized: Record<string, CollectionKey[]> = {};
    for (const [playlistId, ids] of Object.entries(value)) {
        if (!Array.isArray(ids)) continue;
        normalized[playlistId] = [
            ...new Set(
                ids
                    .map(collectionKey)
                    .filter((id): id is CollectionKey => id !== null)
            ),
        ];
    }
    return normalized;
}

export function normalizeStoredBackdrop(item: {
    readonly backdropUrl?: unknown;
    readonly backdrop_url?: unknown;
}): Pick<StoredRecentItem, 'backdropUrl'> {
    const value = item.backdropUrl ?? item.backdrop_url;
    return typeof value === 'string' && value.trim()
        ? { backdropUrl: value.trim() }
        : {};
}

export function normalizeRecentStorage(
    value: unknown
): Record<string, StoredRecentItem[]> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const normalized: Record<string, StoredRecentItem[]> = {};
    for (const [playlistId, items] of Object.entries(value)) {
        if (!Array.isArray(items)) continue;
        normalized[playlistId] = [];
        for (const item of items as (Partial<StoredRecentItem> | null)[]) {
            const id = collectionKey(item?.id);
            if (id !== null && typeof item?.viewedAt === 'string') {
                normalized[playlistId].push({
                    id,
                    viewedAt: item.viewedAt,
                    ...normalizeStoredBackdrop(item),
                    ...(item?.collectionItem &&
                    typeof item.collectionItem.title === 'string' &&
                    (itemCollectionKey(item.collectionItem) === id ||
                        (typeof id === 'number' &&
                            item.collectionItem.xtream_id === id &&
                            itemCollectionKey(item.collectionItem) !== null))
                        ? { collectionItem: item.collectionItem }
                        : {}),
                });
            }
        }
    }
    return normalized;
}

/** Never infer a legacy number from a partially loaded catalog. */
export function findCollectionItems(
    ids: readonly CollectionKey[],
    requestedCatalogRows: readonly XtreamContentItem[],
    snapshots: Record<string, XtreamContentItem>,
    completeCatalog: boolean,
    preferred?: Record<string, CollectionIdentity>
): Map<CollectionKey, XtreamContentItem> {
    const wantedIds = new Set(
        ids.map((key) => typedCollectionRef(key)?.id ?? key)
    );
    const typedItems = new Map<CollectionKey, XtreamContentItem>();
    // Stored aliases are not fresh catalog evidence. Prefer the canonical typed
    // snapshot, including any conflict retained since its legacy alias was copied.
    for (const [storedKey, item] of Object.entries(snapshots)) {
        if (!item || !wantedIds.has(item.xtream_id)) continue;
        const key = itemCollectionKey(item);
        if (key !== null && (storedKey === key || !typedItems.has(key))) {
            typedItems.set(key, item);
        }
    }
    // Track only requested snapshots, not another index of the entire catalog.
    const missingKeys = completeCatalog
        ? new Set(typedItems.keys())
        : undefined;
    const candidates = new Map<CollectionKey, XtreamContentItem>();
    const competingIdentities = new Set<CollectionKey>();
    const uniqueIds = new Map<number, XtreamContentItem | null>();
    for (const item of requestedCatalogRows) {
        const key = itemCollectionKey(item);
        if (key !== null) {
            missingKeys?.delete(key);
            const saved = preferred?.[key] ?? typedItems.get(key);
            const expectedTmdb = normalizeCollectionIdentity(saved).tmdb_id;
            const catalogTmdb = normalizeCollectionIdentity(item).tmdb_id;
            if (expectedTmdb && catalogTmdb && expectedTmdb !== catalogTmdb)
                competingIdentities.add(key);
            const previous = candidates.get(key);
            if (
                !previous ||
                collectionMatchRank(saved, item) >=
                    collectionMatchRank(saved, previous)
            )
                candidates.set(key, item);
        }
        const previous = uniqueIds.get(item.xtream_id);
        uniqueIds.set(
            item.xtream_id,
            previous === null || (previous && previous.type !== item.type)
                ? null
                : item
        );
    }
    for (const [key, item] of candidates)
        typedItems.set(
            key,
            mergeCollectionItem(
                typedItems.get(key),
                item,
                !competingIdentities.has(key)
            )
        );
    for (const key of missingKeys ?? []) {
        const item = typedItems.get(key);
        if (item)
            typedItems.set(key, {
                ...item,
                catalog_status: 'missing',
                // Absence cannot erase an earlier conflict (or ambiguous legacy state).
                catalog_missing_reason:
                    item.catalog_status === 'missing'
                        ? item.catalog_missing_reason
                        : 'absent',
            });
    }
    const results = new Map<CollectionKey, XtreamContentItem>();
    for (const key of ids) {
        if (typeof key === 'string') {
            const item = typedItems.get(key);
            if (item) results.set(key, item);
            continue;
        }
        const snapshot = snapshots[String(key)];
        const snapshotKey = snapshot ? itemCollectionKey(snapshot) : null;
        if (snapshot && snapshot.xtream_id === key && snapshotKey !== null) {
            results.set(key, typedItems.get(snapshotKey) ?? snapshot);
        } else if (completeCatalog) {
            const candidate = uniqueIds.get(key);
            if (candidate) results.set(key, candidate);
        }
    }
    return results;
}

/** Compare duplicates against the original snapshot, never an earlier candidate. */
export function collectionMatchRank(
    saved: CollectionIdentity | undefined,
    item: XtreamContentItem
): number {
    if (!saved || collectionSnapshotMatchesContent(saved, item))
        return CONFIRMED_MATCH;
    if (!collectionSnapshotMatchesContent(saved, item, true)) return 0;
    const known = normalizeCollectionIdentity(saved);
    const sameTmdb =
        !!known.tmdb_id &&
        known.tmdb_id === normalizeCollectionIdentity(item).tmdb_id;
    const rank =
        hasOnlyCatalogReleaseYear(item) && known.release_year != null
            ? item.catalog_release_year === known.release_year ||
              (sameTmdb &&
                  matchesRecordedCatalogYear(saved, item.catalog_release_year))
                ? 6
                : 2
            : 4;
    // A matching TMDB ID breaks ties between sparse rows without overriding date rank.
    return sameTmdb ? rank + 1 : rank;
}

export type CollectionIdentity = Pick<
    XtreamContentItem,
    | 'tmdb_id'
    | 'release_year'
    | 'catalog_release_year'
    | 'catalog_status'
    | 'catalog_missing_reason'
>;

export function hasOnlyCatalogReleaseYear(current: CollectionIdentity) {
    return current.catalog_release_year != null && current.release_year == null;
}

function matchesRecordedCatalogYear(
    saved: CollectionIdentity,
    year: number | null | undefined
): boolean {
    return (
        saved.catalog_release_year === year &&
        (saved.catalog_status === 'present' ||
            (saved.catalog_status === 'missing' &&
                saved.catalog_missing_reason === 'absent'))
    );
}

/** Catalog evidence must confirm every saved identity field before replacing metadata. */
export function collectionSnapshotMatchesContent(
    saved: CollectionIdentity,
    current: CollectionIdentity | undefined,
    allowMissing = false
): boolean {
    const known = normalizeCollectionIdentity(saved);
    const actual = normalizeCollectionIdentity(current);
    return (['tmdb_id', 'release_year'] as const).every(
        (key) =>
            known[key] == null ||
            known[key] === actual[key] ||
            (allowMissing && actual[key] == null)
    );
}

/** Match Electron's metadata boundary, including numeric strings and unknown placeholders. */
export function normalizeCollectionIdentity(
    item: CollectionIdentity | undefined
) {
    const identity = normalizeXtreamFavoriteIdentity({
        tmdbId: item?.tmdb_id,
        releaseYear: item?.release_year,
    });
    return { tmdb_id: identity.tmdbId, release_year: identity.releaseYear };
}

/** Keep the durable snapshot separate until the actual catalog row confirms it. */
export function mergeCollectionItem(
    saved: XtreamContentItem | undefined,
    current: XtreamContentItem,
    allowCatalogYear: boolean
): XtreamContentItem {
    if (!saved) return current;
    const hasCatalogDate = hasOnlyCatalogReleaseYear(current);
    const rank = collectionMatchRank(saved, current);
    const confirmed = rank === CONFIRMED_MATCH;
    const hint = current.catalog_release_year;
    const known = normalizeCollectionIdentity(saved);
    const actual = normalizeCollectionIdentity(current);
    const sameTmdb = !!known.tmdb_id && known.tmdb_id === actual.tmdb_id;
    const exactCatalogMatch = rank === CONFIRMED_CATALOG_DATE_MATCH;
    if (
        !rank ||
        (!confirmed &&
            hasCatalogDate &&
            !allowCatalogYear &&
            !exactCatalogMatch)
    ) {
        return {
            ...saved,
            catalog_status: 'missing',
            catalog_missing_reason: 'identity_conflict',
        };
    }
    if (
        hasCatalogDate &&
        known.release_year &&
        known.release_year !== hint &&
        !sameTmdb &&
        (saved.catalog_status !== 'present' ||
            saved.catalog_release_year !== hint)
    )
        return {
            ...saved,
            catalog_status:
                saved.catalog_status === 'missing' ? 'missing' : 'unknown',
        };
    if (!confirmed)
        return {
            ...saved,
            ...(exactCatalogMatch ||
            (hasCatalogDate && allowsSparseCollectionMatch(saved)) ||
            saved.catalog_missing_reason === 'absent'
                ? {
                      catalog_status: 'present',
                      catalog_missing_reason: undefined,
                  }
                : {}),
            // Routing is current catalog evidence, not saved presentation/identity.
            category_id: current.category_id || saved.category_id,
        };
    return {
        ...saved,
        ...current,
        catalog_status: 'present',
        catalog_missing_reason: undefined,
        title: current.title || saved.title,
        poster_url: current.poster_url || saved.poster_url,
        backdrop_url: current.backdrop_url || saved.backdrop_url,
        tmdb_id: actual.tmdb_id ?? known.tmdb_id,
        release_year: actual.release_year ?? known.release_year,
        original_title: current.original_title || saved.original_title,
        // Provider metadata never owns the user's favorite date/order.
        added_at: saved.added_at ?? current.added_at,
        position: saved.position ?? current.position,
    };
}

export function allowsSparseCollectionMatch(saved: XtreamContentItem): boolean {
    const reason = saved.catalog_missing_reason;
    return (
        reason !== 'identity_conflict' &&
        (saved.catalog_status !== 'missing' || reason === 'absent')
    );
}

export function deduplicateRecentItems(
    items: StoredRecentItem[],
    keyForItem: (item: StoredRecentItem) => CollectionKey = (item) => item.id
): StoredRecentItem[] {
    const unique = new Map<CollectionKey, StoredRecentItem>();
    for (const item of items) {
        const key = keyForItem(item);
        const previous = unique.get(key);
        if (
            !previous ||
            Date.parse(item.viewedAt) > Date.parse(previous.viewedAt)
        )
            unique.set(key, item);
    }
    return [...unique.values()];
}
