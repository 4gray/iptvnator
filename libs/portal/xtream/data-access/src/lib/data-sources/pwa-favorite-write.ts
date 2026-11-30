import {
    XTREAM_FAVORITE_IDENTITY_CONFLICT,
    type ContentMetadataPatch,
} from '@iptvnator/shared/interfaces';
import {
    allowsSparseCollectionMatch,
    hasOnlyCatalogReleaseYear,
    normalizeCollectionIdentity,
    collectionSnapshotMatchesContent,
    itemCollectionKey,
    type CollectionKey,
    type CollectionIdentity,
} from './pwa-collection-identity';
import type { PwaCollectionStorage } from './pwa-collection-storage';
import type {
    XtreamCollectionRef,
    XtreamContentItem,
} from './xtream-data-source.interface';
import { coldFavoriteCandidate } from './pwa-cold-favorite';

export function collectionRefIdentity(ref: XtreamCollectionRef) {
    if (typeof ref === 'number') return undefined;
    const identity = normalizeCollectionIdentity({
        tmdb_id: ref.identity?.tmdbId,
        release_year: ref.identity?.releaseYear,
    });
    return identity.tmdb_id !== undefined || identity.release_year !== undefined
        ? identity
        : undefined;
}

export function isPwaFavorite(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    expected: CollectionIdentity | undefined,
    matchingKeysFor: (ids: CollectionKey[]) => Set<CollectionKey>
): boolean {
    const ids = storage.getFavoritesFromStorage()[playlistId] ?? [];
    const matchingKeys = matchingKeysFor(ids);
    return (
        ids.some((id) => matchingKeys.has(id)) &&
        !hasFavoriteIdentityConflict(storage, playlistId, key) &&
        !hasFavoriteIdentityConflict(storage, playlistId, key, expected)
    );
}

function collectionHasAlternateCatalogYear(
    saved: CollectionIdentity,
    current: CollectionIdentity
): boolean {
    if (!hasOnlyCatalogReleaseYear(current)) return false;
    const known = normalizeCollectionIdentity(saved);
    const catalog = normalizeCollectionIdentity(current);
    return (
        known.tmdb_id !== undefined &&
        known.tmdb_id === catalog.tmdb_id &&
        known.release_year !== undefined &&
        known.release_year !== current.catalog_release_year
    );
}

function hasFavoriteIdentityConflict(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    expected?: CollectionIdentity
): boolean {
    const favorites = storage.resolveItems(
        playlistId,
        storage.getFavoritesFromStorage()[playlistId] ?? []
    );
    const saved = [...favorites.values()].find(
        (item) => itemCollectionKey(item) === key
    );
    if (!saved) return false;
    const snapshots = { [key]: saved };
    const compatibleWhenSparse = allowsSparseCollectionMatch(saved);
    const readCatalog = () =>
        storage.resolveItems(playlistId, [key], true, snapshots).get(key);
    const actual = expected ?? readCatalog();
    if (collectionSnapshotMatchesContent(saved, actual, compatibleWhenSparse))
        return false;
    if (!compatibleWhenSparse || !expected) return true;
    const catalog = readCatalog();
    return !(
        catalog &&
        collectionHasAlternateCatalogYear(saved, catalog) &&
        collectionSnapshotMatchesContent(expected, {
            tmdb_id: catalog.tmdb_id,
            release_year: catalog.catalog_release_year,
        }) &&
        storage.hasCurrentCatalogEvidence(playlistId, key, saved)
    );
}

/** Keep removal and its identity guard in one synchronous storage operation. */
export function removePwaFavorite(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    expected: ReturnType<typeof collectionRefIdentity>,
    matchingKeysFor: (ids: CollectionKey[]) => Set<CollectionKey>
): void {
    if (hasFavoriteIdentityConflict(storage, playlistId, key, expected))
        throw new Error(XTREAM_FAVORITE_IDENTITY_CONFLICT);

    const allFavorites = storage.getFavoritesFromStorage();
    if (allFavorites[playlistId]) {
        const matchingKeys = matchingKeysFor(allFavorites[playlistId]);
        allFavorites[playlistId] = allFavorites[playlistId].filter(
            (id) => !matchingKeys.has(id)
        );
    }
    storage.saveFavoritesToStorage(allFavorites);
}

/** Cold-detail preparation belongs to the explicit action, not app startup. */
export async function savePwaFavorite(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    expected: ReturnType<typeof collectionRefIdentity>,
    current: (
        catalogOnly?: boolean,
        identity?: CollectionIdentity
    ) => XtreamContentItem | undefined,
    hydrate: () => Promise<unknown>,
    enrichCatalog: (patch: ContentMetadataPatch) => Promise<void>,
    matchingKeysFor: (ids: CollectionKey[]) => Set<CollectionKey>,
    backdropUrl?: string
): Promise<void> {
    if (
        expected &&
        !Object.values(
            storage.getCollectionItemsFromStorage()[playlistId] ?? {}
        ).some((item) => itemCollectionKey(item) === key)
    ) {
        if (!current()) await hydrate();
        if (current(true))
            await enrichCatalog({
                tmdbId: expected.tmdb_id,
                releaseYear: expected.release_year,
            });
    }
    addPwaFavorite(
        storage,
        playlistId,
        key,
        current(true, expected),
        matchingKeysFor,
        backdropUrl,
        expected
    );
}

/** Loaded only for an explicit favorite action; all storage writes remain synchronous. */
function addPwaFavorite(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    current: XtreamContentItem | undefined,
    matchingKeysFor: (ids: CollectionKey[]) => Set<CollectionKey>,
    backdropUrl?: string,
    expected?: Pick<XtreamContentItem, 'tmdb_id' | 'release_year'>
): void {
    if (
        hasFavoriteIdentityConflict(storage, playlistId, key) ||
        hasFavoriteIdentityConflict(storage, playlistId, key, expected)
    ) {
        throw new Error(XTREAM_FAVORITE_IDENTITY_CONFLICT);
    }
    const allFavorites = storage.getFavoritesFromStorage();
    const ids = (allFavorites[playlistId] ??= []);
    const matchingKeys = matchingKeysFor(ids);
    if (!ids.some((id) => matchingKeys.has(id))) {
        const candidate = expected
            ? [
                  current,
                  ...(storage
                      .getRecentItemsFromStorage()
                      [playlistId]?.map((entry) => entry.collectionItem) ?? []),
                  coldFavoriteCandidate(storage, playlistId, key),
                  ...Object.values(
                      storage.getCollectionItemsFromStorage()[playlistId] ?? {}
                  ),
              ].find(
                  (item) =>
                      item &&
                      itemCollectionKey(item) === key &&
                      collectionSnapshotMatchesContent(expected, item)
              )
            : current;
        if (expected && !candidate)
            throw new Error('XTREAM_FAVORITE_SAVE_FAILED');
        prepareReplacement(
            storage,
            playlistId,
            key,
            candidate,
            backdropUrl,
            candidate === current
        );
        ids.push(key);
    }
    storage.saveFavoritesToStorage(allFavorites);
    storage.getLocalFavorites(playlistId);
    storage.saveCollectionItemSnapshot(playlistId, key, backdropUrl);
}

/** Only a new explicit favorite can replace the identity of a removed favorite. */
function prepareReplacement(
    storage: PwaCollectionStorage,
    playlistId: string,
    key: CollectionKey,
    current: XtreamContentItem | undefined,
    backdropUrl?: string,
    catalogEvidence = true
): void {
    if (!current) return;
    const allItems = storage.getCollectionItemsFromStorage();
    const snapshots = allItems[playlistId] ?? {};
    const keys = Object.keys(snapshots).filter(
        (storedKey) => itemCollectionKey(snapshots[storedKey]) === key
    );
    if (
        (keys.length > 0 || catalogEvidence) &&
        keys.every(
            (storedKey) =>
                collectionSnapshotMatchesContent(
                    snapshots[storedKey],
                    current
                ) &&
                (catalogEvidence ||
                    collectionSnapshotMatchesContent(
                        current,
                        snapshots[storedKey]
                    ))
        )
    )
        return;
    // Recent may still share the old snapshot. Detach it before replacing that
    // snapshot, or saving an unwatched replacement would rewrite viewing history.
    const allRecent = storage.getRecentItemsFromStorage();
    let detached = false;
    const recent = (allRecent[playlistId] ?? []).map((entry) => {
        const saved =
            snapshots[String(entry.id)] ??
            (entry.id === key ? snapshots[keys[0]] : undefined);
        if (entry.collectionItem || !saved || itemCollectionKey(saved) !== key)
            return entry;
        detached = true;
        return { ...entry, collectionItem: saved };
    });
    if (detached)
        storage.saveRecentItemsToStorage(
            {
                ...allRecent,
                [playlistId]: recent,
            },
            { userEdit: false }
        );

    for (const storedKey of new Set([...keys, String(key)])) {
        snapshots[storedKey] = {
            ...current,
            backdrop_url: current.backdrop_url || backdropUrl?.trim(),
        };
    }
    // Required before adding the reference: quota must not revive the old identity.
    storage.saveCollectionItemsToStorage({
        ...allItems,
        [playlistId]: snapshots,
    });
}
