import {
    collectionPlaylistBridge,
    invokeCollection,
} from './collection-playlist-bridge';
import { EnvironmentInjector, inject } from '@angular/core';
import type { HistoryPlaylistBridge } from '@iptvnator/services/history-events';
import { historyProfileUsed } from './history-consent';
export function historyPlaylistBridgeFactory(): HistoryPlaylistBridge {
    const injector = inject(EnvironmentInjector);
    return collectionPlaylistBridge('recentlyViewed', historyProfileUsed, () =>
        loadHistoryRuntime(injector)
    );
}
export async function loadHistoryRuntime(injector: EnvironmentInjector) {
    const { HistorySyncRuntime } = await import('./history-sync-runtime');
    return injector.get(HistorySyncRuntime);
}
export async function invokeHistory(
    injector: EnvironmentInjector,
    raw: import('@iptvnator/portal/xtream/data-access').IXtreamDataSource,
    method: string,
    args: unknown[]
) {
    const source =
        method === 'clearRecentItems'
            ? args[0]
            : method === 'addRecentItem' || method === 'removeRecentItem'
              ? args[1]
              : undefined;
    return invokeCollection(
        'history',
        source,
        () => loadHistoryRuntime(injector),
        raw,
        method,
        args
    );
}
