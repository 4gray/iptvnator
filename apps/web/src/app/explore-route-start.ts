import { computed, inject, signal, type Signal } from '@angular/core';
import {
    buildExploreHistoryItems,
    ExploreGraphService,
    type ExploreNode,
    type ExploreStartItem,
} from '@iptvnator/services';
import type { PortalRecentItem } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';

export interface ExploreStartFeed {
    /** Recently watched movies and series, as starting points. */
    readonly history: Signal<ExploreStartItem[]>;
    readonly searchResults: Signal<ExploreNode[]>;
    readonly searching: Signal<boolean>;
    search(query: string): void;
}

/**
 * The parts of Explore that are not the graph: the search box and the
 * "continue from what you watched" row. Call in an injection context.
 */
export function injectExploreStartFeed(): ExploreStartFeed {
    const explore = inject(ExploreGraphService);
    const dashboard = inject(DashboardDataService);
    const searchResults = signal<ExploreNode[]>([]);
    const searching = signal(false);
    let request = 0;

    void dashboard.reloadGlobalRecentItems().catch(() => undefined);

    return {
        history: computed(() =>
            buildExploreHistoryItems(
                dashboard.globalRecentVodItems() as readonly PortalRecentItem[]
            )
        ),
        searchResults,
        searching,
        search(query: string): void {
            const current = ++request;
            if (!query.trim()) {
                searchResults.set([]);
                searching.set(false);
                return;
            }
            searching.set(true);
            explore
                .search(query)
                .catch(() => [] as ExploreNode[])
                .then((results) => {
                    if (current !== request) return;
                    searchResults.set(results);
                    searching.set(false);
                });
        },
    };
}
