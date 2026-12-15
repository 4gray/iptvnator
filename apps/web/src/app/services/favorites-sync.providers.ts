import {
    collectionPlaylistBridge,
    invokeCollection,
} from './collection-playlist-bridge';
import { EnvironmentInjector, inject } from '@angular/core';
import { favoritesProfileUsed } from './favorites-consent';
import type { FavoritesPlaylistBridge } from '@iptvnator/services/favorites-events';
export function favoritesPlaylistBridgeFactory(): FavoritesPlaylistBridge {
    const injector = inject(EnvironmentInjector);
    return collectionPlaylistBridge('favorites', favoritesProfileUsed, () =>
        loadFavoritesRuntime(injector)
    );
}
export async function loadFavoritesRuntime(injector: EnvironmentInjector) {
    const { FavoritesSyncRuntime } = await import('./favorites-sync-runtime');
    return injector.get(FavoritesSyncRuntime);
}
export async function invokeFavorites(
    injector: EnvironmentInjector,
    raw: import('@iptvnator/portal/xtream/data-access').IXtreamDataSource,
    method: string,
    args: unknown[]
) {
    const source =
        method === 'addFavorite' || method === 'removeFavorite'
            ? args[1]
            : undefined;
    return invokeCollection(
        'favorites',
        source,
        () => loadFavoritesRuntime(injector),
        raw,
        method,
        args
    );
}
