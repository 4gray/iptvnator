import {
    activePersonalScope,
    requirePersonalScope,
} from '@iptvnator/services/profiles';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { EnvironmentInjector, inject } from '@angular/core';
import type { HistoryPlaylistBridge } from '@iptvnator/services/history-events';
import { historyProfileUsed } from './history-consent';
export function historyPlaylistBridgeFactory(): HistoryPlaylistBridge {
    const injector = inject(EnvironmentInjector);
    return {
        active: () =>
            activePersonalScope() !== 'shared' || historyProfileUsed(),
        project: async (playlist) => {
            if (historyProfileUsed())
                return (await loadHistoryRuntime(injector)).project(playlist);
            return playlist && activePersonalScope() !== 'shared'
                ? { ...playlist, recentlyViewed: [] }
                : playlist;
        },
        mutate: async (playlist, action) => {
            if (!historyProfileUsed()) return null;
            const scope = activePersonalScope();
            const runtime = await loadHistoryRuntime(injector);
            requirePersonalScope(scope);
            return runtime.mutate(playlist, action);
        },
    };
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
    const current =
        typeof source === 'string'
            ? captureHistoryOwner(
                  sourceConnection()?.instanceId,
                  source,
                  () => sourceConnection()?.instanceId,
                  'history'
              )
            : () => true;
    const runtime = await loadHistoryRuntime(injector);
    if (!current()) throw new Error('History action ownership changed.');
    return runtime.invoke(raw, method, args);
}
