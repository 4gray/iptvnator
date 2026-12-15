import { historyProfileUsed } from './history-consent';
import { invokeHistory } from './history-sync.providers';
import { profileRawFallback } from './favorites-profile-fallback';
import { favoritesProfileUsed } from './favorites-consent';
import { invokeFavorites } from './favorites-sync.providers';
import {
    createRandomId,
    type PlayerContentInfo,
    type PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import { EnvironmentInjector, inject } from '@angular/core';
import {
    xtreamDataSourceFactory,
    type IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access/data-sources';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
    requirePlaybackPersonalScope,
} from '@iptvnator/services/profiles/active-scope';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import { activityEnabled } from './activity-consent';
import type { ActivitySyncRuntime } from './activity-sync-runtime';

const runtimes = new WeakMap<
    EnvironmentInjector,
    Promise<ActivitySyncRuntime>
>();

export function activityDataSourceFactory(): IXtreamDataSource {
    const injector = inject(EnvironmentInjector);
    return new Proxy(xtreamDataSourceFactory(), {
        get(target, key) {
            if (key === 'supportsPortableHistory')
                return (sourceId: string) =>
                    historyProfileUsed()
                        ? invokeHistory(
                              injector,
                              target,
                              'supportsPortableHistory',
                              [sourceId]
                          )
                        : false;
            if (key === 'supportsPortableFavorites')
                return (sourceId: string) =>
                    favoritesProfileUsed()
                        ? invokeFavorites(
                              injector,
                              target,
                              'supportsPortableFavorites',
                              [sourceId]
                          )
                        : false;
            const value = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            const local = value.bind(target);
            const method = String(key);
            const rawCollection = async (...args: unknown[]) => {
                if (activePersonalScope() !== DEFAULT_PERSONAL_SCOPE)
                    return profileRawFallback(method);
                if (!method.startsWith('get') && method !== 'isFavorite')
                    return local(...args);
                const guard = capturePersonalScopeGuard();
                const result = await local(...args);
                guard();
                return result;
            };
            if (
                [
                    'getFavorites',
                    'addFavorite',
                    'removeFavorite',
                    'isFavorite',
                ].includes(method)
            )
                return (...args: unknown[]) =>
                    favoritesProfileUsed()
                        ? invokeFavorites(injector, target, method, args)
                        : rawCollection(...args);
            if (
                [
                    'getRecentItems',
                    'addRecentItem',
                    'removeRecentItem',
                    'clearRecentItems',
                ].includes(method)
            )
                return (...args: unknown[]) =>
                    historyProfileUsed()
                        ? invokeHistory(injector, target, method, args)
                        : rawCollection(...args);
            if (!method.includes('PlaybackPosition')) return local;
            return async (...args: unknown[]) => {
                if (method === 'savePlaybackPosition')
                    requirePlaybackPersonalScope(
                        args[1] as PlaybackPositionData
                    );
                else if (method === 'savePlaybackPositionsBatch')
                    (args[1] as PlaybackPositionData[]).forEach(
                        requirePlaybackPersonalScope
                    );
                const guard = capturePersonalScopeGuard();
                const existing = runtimes.get(injector);
                // The raw store is the household's: another profile takes the
                // runtime, which gives it no progress without its activity sync.
                let result: unknown;
                if (
                    !existing &&
                    !activityEnabled() &&
                    activePersonalScope() === DEFAULT_PERSONAL_SCOPE
                ) {
                    result = await local(...args);
                } else {
                    const service = await (existing ??
                        loadActivityRuntime(injector));
                    guard();
                    result = await service.invoke(target, method, args);
                }
                if (method.startsWith('get')) guard();
                return result;
            };
        },
    }) as IXtreamDataSource;
}

export function activityEventsFactory() {
    const injector = inject(EnvironmentInjector);
    return {
        active: activityEnabled,
        checkpoint: async (position: PlaybackPositionData) => {
            if (!activityEnabled()) return;
            await (await loadActivityRuntime(injector)).checkpoint(position);
        },
        begin: async (
            info: PlayerContentInfo,
            startTime?: number,
            title?: string
        ) => {
            const scope = activePersonalScope();
            if (!activityEnabled() && scope === DEFAULT_PERSONAL_SCOPE) return;
            info.activitySessionId ??= createRandomId();
            if (title) info.activityTitle = title.slice(0, 512);
            await (
                await loadActivityRuntime(injector)
            ).begin(info, startTime, scope);
        },
        register: async (
            sourceId: string,
            positions: PlaybackPositionData[]
        ) => {
            if (!activityEnabled()) return;
            (await loadActivityRuntime(injector)).register(sourceId, positions);
        },
    };
}

export function loadActivityRuntime(
    injector: EnvironmentInjector
): Promise<ActivitySyncRuntime> {
    const existing = runtimes.get(injector);
    if (existing) return existing;
    const loading = import('./activity-sync-runtime').then(
        ({ ActivitySyncRuntime }) => injector.get(ActivitySyncRuntime)
    );
    runtimes.set(injector, loading);
    void loading.catch(() => runtimes.delete(injector));
    return loading;
}
