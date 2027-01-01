import { computed, Signal } from '@angular/core';
import { patchState } from '@ngrx/signals';
import { createLogger } from '@iptvnator/portal/shared/util';
import { DataService, ParentalLockService } from '@iptvnator/services';
import { StalkerContentItem } from '../../models';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { StalkerPortalRepairService } from '../../stalker-portal-repair.service';
import { StalkerSessionService } from '../../stalker-session.service';
import { activeStalkerGenre } from './with-stalker-content.genres';
import { stalkerCatalogSortBy } from './with-stalker-selection.feature';
import {
    CatalogReturn,
    CatalogWindow,
    catalogWindowKey,
    StalkerContentStore,
} from './with-stalker-content.state';

/**
 * Services and the paging bookkeeping that the content resource loaders
 * share. One instance per store.
 */
export interface StalkerContentRuntime {
    readonly store: StalkerContentStore;
    readonly logger: ReturnType<typeof createLogger>;
    readonly requestDeps: {
        dataService: DataService;
        stalkerSession: StalkerSessionService;
        portalRepair: StalkerPortalRepairService;
    };
    readonly itvCache: StalkerItvCacheService;
    readonly parentalLock: ParentalLockService;
    /** Whether the experimental local catalog copy may answer. */
    readonly localCatalog: () => boolean | undefined;
    /** Which side answered page 1 of each list being paged through. */
    readonly catalogPageSources: Map<string, 'local' | 'portal'>;
    /**
     * Sections (`playlist key` + type) whose categories on screen are the
     * remembered ones, not the portal's: the next load asks the portal again.
     */
    readonly rememberedCategorySections: Set<string>;
    lastLivePageKey: string;
    // Withheld row ids seen while accumulating
    // the current list. A page that adds only withheld ids still
    // counts as progress, so paging continues past it; a page
    // adding nothing new — withheld or not — is a stalled portal.
    withheldSeenKey: string;
    readonly withheldSeenIds: Set<string>;
    /** Includes permanent hides, even when the lock is inactive. */
    readonly visibilityKey: Signal<string>;
    lastVisibilityKey: string | null;
    latestCatalogWindow: CatalogWindow | null;
    catalogReturn: CatalogReturn | null;
}

export function createStalkerContentRuntime(deps: {
    store: StalkerContentStore;
    logger: ReturnType<typeof createLogger>;
    dataService: DataService;
    stalkerSession: StalkerSessionService;
    portalRepair: StalkerPortalRepairService;
    itvCache: StalkerItvCacheService;
    parentalLock: ParentalLockService;
    localCatalog?: () => boolean | undefined;
}): StalkerContentRuntime {
    const { store, parentalLock } = deps;
    return {
        store,
        logger: deps.logger,
        requestDeps: {
            dataService: deps.dataService,
            stalkerSession: deps.stalkerSession,
            portalRepair: deps.portalRepair,
        },
        itvCache: deps.itvCache,
        parentalLock,
        localCatalog: deps.localCatalog ?? (() => false),
        catalogPageSources: new Map(),
        rememberedCategorySections: new Set<string>(),
        lastLivePageKey: '',
        withheldSeenKey: '',
        withheldSeenIds: new Set<string>(),
        visibilityKey: computed(() =>
            JSON.stringify([
                parentalLock.version(),
                store.currentPlaylist()?.hiddenStalkerCategories?.[
                    store.selectedContentType()
                ],
            ])
        ),
        lastVisibilityKey: null,
        latestCatalogWindow: null,
        catalogReturn: null,
    };
}

/** Only movie and series pages follow the catalog order. */
export function catalogSortBy(runtime: StalkerContentRuntime): string | null {
    const type = runtime.store.selectedContentType();
    return type === 'vod' || type === 'series'
        ? stalkerCatalogSortBy(runtime.store.contentSortMode())
        : null;
}

function currentCatalogKey(runtime: StalkerContentRuntime): string {
    const { store } = runtime;
    return catalogWindowKey({
        currentPlaylist: store.currentPlaylist(),
        contentType: store.selectedContentType(),
        category: store.selectedCategoryId(),
        search: store.searchPhrase(),
        sortBy: catalogSortBy(runtime),
        genre: activeStalkerGenre(store),
        visibilityKey: runtime.visibilityKey(),
    });
}

export function saveCatalogSimilarReturn(
    runtime: StalkerContentRuntime,
    navigationId: number
): boolean {
    const window = runtime.latestCatalogWindow;
    if (
        !window ||
        window.key !== currentCatalogKey(runtime) ||
        window.rows !== runtime.store.paginatedContent()
    ) {
        return false;
    }
    runtime.catalogReturn = {
        ...window,
        navigationId,
        totalCount: runtime.store.totalCount(),
        withheldKey: runtime.withheldSeenKey,
        withheldIds: [...runtime.withheldSeenIds],
    };
    return true;
}

export function restoreCatalogSimilarReturn(
    runtime: StalkerContentRuntime,
    navigationId: number,
    setRows: (rows: StalkerContentItem[]) => void
): void {
    const snapshot = runtime.catalogReturn;
    if (snapshot?.navigationId !== navigationId) return;
    runtime.catalogReturn = null;
    if (snapshot.key !== currentCatalogKey(runtime)) return;

    runtime.withheldSeenKey = snapshot.withheldKey;
    runtime.withheldSeenIds.clear();
    for (const id of snapshot.withheldIds) {
        runtime.withheldSeenIds.add(id);
    }
    runtime.latestCatalogWindow = snapshot;
    runtime.lastVisibilityKey = runtime.visibilityKey();
    runtime.store.setPage?.(snapshot.page);
    patchState(runtime.store, {
        paginatedContent: snapshot.rows,
        totalCount: snapshot.totalCount,
        contentError: null,
        appendError: null,
    });
    setRows(snapshot.rows);
}
