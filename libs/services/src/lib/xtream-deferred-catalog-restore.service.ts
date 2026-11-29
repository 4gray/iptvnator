import type { ElectronBridgeRecentItemsBatchItem } from '@iptvnator/shared/interfaces';
import { Injectable } from '@angular/core';
import { sourceProfileStorageKey } from './source-sync/source-profile-storage';
import {
    normalizeXtreamPendingRestoreState,
    XtreamContentType,
    XtreamPendingRestoreState,
    XtreamHistoryRecovery,
    XtreamBackupRecentlyViewedItem,
    createRandomId,
} from '@iptvnator/shared/interfaces';

const prefix = 'xtream-catalog-restore-';
const empty = (): XtreamPendingRestoreState => ({
    favorites: [],
    playbackPositions: [],
    hiddenCategories: [],
    recentlyViewed: [],
});
const categoryType = (type: string) => (type === 'movies' ? 'movie' : type);
function merge<T>(older: T[], current: T[], key: (item: T) => string): T[] {
    return Array.from(
        new Map(
            [...older, ...current].map((item) => [key(item), item])
        ).values()
    );
}
export interface DeferredCatalogSnapshot {
    readonly key: string;
    readonly raw: string | null;
    readonly generation: string | null;
    readonly state: XtreamPendingRestoreState;
}
type CatalogState = Pick<
    XtreamPendingRestoreState,
    'hiddenCategories' | 'recentlyViewed'
>;

/** Dormant catalog-dependent backup data is not an active/failed import gate. */
@Injectable({ providedIn: 'root' })
export class XtreamDeferredCatalogRestoreService {
    private read(playlistId: string): DeferredCatalogSnapshot {
        const key = sourceProfileStorageKey(prefix + playlistId);
        const raw = localStorage.getItem(key);
        if (!raw) return { key, raw, generation: null, state: empty() };
        const parsed = JSON.parse(raw);
        if (
            parsed?.version !== 1 ||
            !Array.isArray(parsed.hiddenCategories) ||
            !Array.isArray(parsed.recentlyViewed)
        ) {
            throw new Error('Deferred catalog restore is unreadable.');
        }
        return {
            key,
            raw,
            generation:
                typeof parsed.generation === 'string'
                    ? parsed.generation
                    : parsed.generation === null &&
                        parsed.catalogSnapshot?.key === key &&
                        parsed.catalogSnapshot?.generation === null
                      ? null
                      : 'legacy',
            state: normalizeXtreamPendingRestoreState(parsed),
        };
    }

    private write(playlistId: string, state: XtreamPendingRestoreState): void {
        const key = sourceProfileStorageKey(prefix + playlistId);
        const hasData =
            state.hiddenCategories.length ||
            state.recentlyViewed.length ||
            state.catalogSnapshot ||
            state.favoritesRestoreId;
        const previousRaw = localStorage.getItem(key);
        if (!hasData && !previousRaw) return;
        const previous =
            hasData && previousRaw ? JSON.parse(previousRaw) : null;
        const generation = hasData
            ? state.catalogSnapshot?.key === key
                ? state.catalogSnapshot.generation
                : previous?.favoritesRestoreId === state.favoritesRestoreId &&
                    typeof previous?.generation === 'string'
                  ? previous.generation
                  : createRandomId()
            : null;
        const encoded = hasData
            ? JSON.stringify({
                  version: 1,
                  generation,
                  revision: createRandomId(),
                  ...state,
              })
            : '';
        localStorage.setItem(key, encoded);
        if (localStorage.getItem(key) !== encoded)
            throw new Error('Could not retain deferred catalog restore.');
        if (!encoded) {
            // A verified tombstone remains safe even if removal is unavailable.
            try {
                localStorage.removeItem(key);
            } catch {
                /* Keep the tombstone. */
            }
        }
    }

    private combined(
        parked: CatalogState,
        current: CatalogState
    ): CatalogState {
        return {
            hiddenCategories: merge(
                parked.hiddenCategories,
                current.hiddenCategories,
                (row) => `${row.categoryType}:${row.xtreamId}`
            ),
            recentlyViewed: merge(
                parked.recentlyViewed,
                current.recentlyViewed,
                (row) => `${row.contentType}:${row.xtreamId}`
            ),
        };
    }

    private filterCatalogs(
        state: CatalogState,
        available: readonly XtreamContentType[],
        include = true
    ): CatalogState {
        const types = new Set<string>(available);
        return {
            hiddenCategories: state.hiddenCategories.filter(
                (row) => types.has(categoryType(row.categoryType)) === include
            ),
            recentlyViewed: state.recentlyViewed.filter(
                (row) => types.has(row.contentType) === include
            ),
        };
    }

    /** Retain every unresolved identity BEFORE the caller applies its restore. */
    prepare(
        playlistId: string,
        state: XtreamPendingRestoreState,
        available: readonly XtreamContentType[],
        currentIsResolved = false,
        historyIsResolved = false,
        currentCategories: CatalogState['hiddenCategories'] = []
    ): { state: XtreamPendingRestoreState; snapshot: DeferredCatalogSnapshot } {
        const stored = this.read(playlistId).state;
        // An explicit new backup is authoritative, unlike a cache refresh/retry.
        const previous =
            state.favoritesRestoreId &&
            state.favoritesRestoreId !== stored.favoritesRestoreId
                ? empty()
                : stored;
        const authoritativeCategories = new Set(
            currentCategories.map(
                (row) => `${row.categoryType}:${row.xtreamId}`
            )
        );
        const parked: XtreamPendingRestoreState = {
            ...empty(),
            ...(state.preservePlaybackPositions && state.catalogSnapshot
                ? { catalogSnapshot: state.catalogSnapshot }
                : {}),
            ...(state.favoritesRestoreId || previous.favoritesRestoreId
                ? {
                      favoritesRestoreId:
                          state.favoritesRestoreId ??
                          previous.favoritesRestoreId,
                  }
                : {}),
            ...this.combined(
                {
                    ...previous,
                    hiddenCategories: previous.hiddenCategories.filter(
                        (row) =>
                            !authoritativeCategories.has(
                                `${row.categoryType}:${row.xtreamId}`
                            )
                    ),
                },
                {
                    hiddenCategories: state.hiddenCategories,
                    recentlyViewed: currentIsResolved
                        ? []
                        : state.recentlyViewed,
                }
            ),
        };
        if (historyIsResolved) parked.recentlyViewed = state.recentlyViewed;
        this.write(playlistId, parked);
        const ready = this.combined(
            this.filterCatalogs(parked, available),
            currentIsResolved ? state : this.filterCatalogs(state, available)
        );
        return {
            state: { ...state, ...ready },
            snapshot: this.read(playlistId),
        };
    }

    /** Consume only applied catalog data, never a concurrently replaced record. */
    complete(
        playlistId: string,
        snapshot: DeferredCatalogSnapshot,
        _available: readonly XtreamContentType[],
        consumedHistory?: {
            identities: readonly {
                contentType: XtreamContentType;
                xtreamId: number;
            }[];
            afterClearHistory?: readonly XtreamBackupRecentlyViewedItem[];
        },
        consumedCategories: CatalogState['hiddenCategories'] = []
    ): void {
        const current = this.read(playlistId);
        if (current.key !== snapshot.key || current.raw !== snapshot.raw)
            return;
        const categories = new Set(
            consumedCategories.map(
                (row) => `${row.categoryType}:${row.xtreamId}`
            )
        );
        const remaining = {
            hiddenCategories: snapshot.state.hiddenCategories.filter(
                (row) => !categories.has(`${row.categoryType}:${row.xtreamId}`)
            ),
            recentlyViewed: snapshot.state.recentlyViewed,
        };
        const consumed = new Set(
            consumedHistory?.identities.map(
                (row) => `${row.contentType}:${row.xtreamId}`
            )
        );
        // A sticky cleared flag only invalidates pre-clear entries. The native
        // journal can contain newer watches whose content is missing again.
        const afterClear = consumedHistory?.afterClearHistory;
        const afterClearById =
            afterClear &&
            new Map(
                afterClear.map((row) => [
                    `${row.contentType}:${row.xtreamId}`,
                    row,
                ])
            );
        remaining.recentlyViewed = remaining.recentlyViewed
            .filter((row) => {
                const key = `${row.contentType}:${row.xtreamId}`;
                return (
                    !consumed.has(key) &&
                    (!afterClearById || afterClearById.has(key))
                );
            })
            .map(
                (row) =>
                    afterClearById?.get(`${row.contentType}:${row.xtreamId}`) ??
                    row
            );
        this.write(playlistId, { ...snapshot.state, ...remaining });
    }

    forExport(
        playlistId: string,
        current: CatalogState,
        restoreId?: string,
        recovery?: Pick<
            XtreamHistoryRecovery,
            'contentTypes' | 'removed' | 'cleared'
        > & {
            currentCategories?: XtreamPendingRestoreState['hiddenCategories'];
            snapshot?: XtreamPendingRestoreState['catalogSnapshot'];
        }
    ): CatalogState {
        const snapshot = this.read(playlistId);
        const stored = snapshot.state;
        if (
            !recovery?.snapshot ||
            recovery.snapshot.key !== snapshot.key ||
            recovery.snapshot.generation !== snapshot.generation
        )
            recovery = undefined;
        const parked =
            restoreId && restoreId !== stored.favoritesRestoreId
                ? empty()
                : stored;
        const remaining = { ...parked };
        const currentIds = new Set(
            recovery?.currentCategories?.map(
                (row) => `${row.categoryType}:${row.xtreamId}`
            )
        );
        remaining.hiddenCategories = remaining.hiddenCategories.filter(
            (row) => !currentIds.has(`${row.categoryType}:${row.xtreamId}`)
        );
        remaining.recentlyViewed = recovery?.cleared
            ? []
            : remaining.recentlyViewed.filter(
                  (row) =>
                      !recovery?.removed?.some(
                          (removed) =>
                              removed.contentType === row.contentType &&
                              removed.xtreamId === row.xtreamId
                      )
              );
        return this.combined(remaining, current);
    }

    getSnapshot(playlistId: string): DeferredCatalogSnapshot {
        return this.read(playlistId);
    }

    clear(playlistId: string): void {
        this.write(playlistId, empty());
    }

    private ids(playlistId?: string): string[] {
        const scopedPrefix = sourceProfileStorageKey(prefix);
        return playlistId
            ? [playlistId]
            : Array.from({ length: localStorage.length }, (_, index) =>
                  localStorage.key(index)
              )
                  .filter(
                      (key): key is string => !!key?.startsWith(scopedPrefix)
                  )
                  .map((key) => key.slice(scopedPrefix.length));
    }

    clearAll(): void {
        for (const id of this.ids()) this.clear(id);
    }

    removeLiveHistory(
        items: readonly ElectronBridgeRecentItemsBatchItem[]
    ): void {
        const sources = new Map<string, Set<number>>();
        for (const item of items) {
            if ('contentId' in item) continue;
            const ids = sources.get(item.playlistId) ?? new Set<number>();
            ids.add(item.liveXtreamId);
            sources.set(item.playlistId, ids);
        }
        for (const [id, ids] of sources) {
            const snapshot = this.read(id);
            const { state } = snapshot;
            const recentlyViewed = state.recentlyViewed.filter(
                (row) => row.contentType !== 'live' || !ids.has(row.xtreamId)
            );
            if (recentlyViewed.length !== state.recentlyViewed.length)
                this.write(id, {
                    ...state,
                    catalogSnapshot: state.catalogSnapshot ?? {
                        key: snapshot.key,
                        generation: snapshot.generation,
                    },
                    recentlyViewed,
                });
        }
    }

    /** Explicit history clearing must not resurrect dormant history later. */
    clearHistory(playlistId?: string): void {
        for (const id of this.ids(playlistId)) {
            const snapshot = this.read(id);
            this.write(id, {
                ...snapshot.state,
                catalogSnapshot: snapshot.state.catalogSnapshot ?? {
                    key: snapshot.key,
                    generation: snapshot.generation,
                },
                recentlyViewed: [],
            });
        }
    }
}

export function updateDeferredHistory(
    scope?: string | ElectronBridgeRecentItemsBatchItem[]
): void {
    const deferred = new XtreamDeferredCatalogRestoreService();
    if (Array.isArray(scope)) deferred.removeLiveHistory(scope);
    else deferred.clearHistory(scope);
}

export {
    prepareLegacyCatalogHistoryRecovery,
    readCatalogRecoveryVisibility,
    captureCatalogCacheRecoveryState,
    exportCatalogRecoveryState,
    beginCatalogHistoryRecovery,
    clearCatalogHistoryRecovery,
    completeCatalogHistoryRecovery,
    completeExplicitCatalogHistoryRestore,
    explicitCatalogHistoryForReplay,
    readCatalogHistoryRecovery,
} from './xtream-catalog-history-recovery';

export { resolveAvailableCatalogs } from './xtream-catalog-availability';
export {
    readExplicitCatalogVisibility,
    clearExplicitCatalogVisibility,
    explicitCategoryVisibilityForReplay,
} from './xtream-explicit-category-visibility';
