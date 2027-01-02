import {
    collectionPlaylistBridge,
    invokeCollection,
} from './collection-playlist-bridge';
import { EnvironmentInjector, inject } from '@angular/core';
import { favoritesProfileUsed } from './favorites-consent';
import type {
    FavoritesPlaylistBridge,
    M3uFavoriteAddressMoves,
} from '@iptvnator/services/favorites-events';
export function favoritesPlaylistBridgeFactory(): FavoritesPlaylistBridge {
    const injector = inject(EnvironmentInjector);
    return collectionPlaylistBridge('favorites', favoritesProfileUsed, () =>
        loadFavoritesRuntime(injector)
    );
}
/** Favorite folders load with the first refresh that moved a favorite. */
export function m3uFavoriteAddressMovesFactory(): M3uFavoriteAddressMoves {
    const injector = inject(EnvironmentInjector);
    return async (playlistId, moves) => {
        const { moveFavoriteFolders } =
            await import('./m3u-favorite-folder-moves');
        await moveFavoriteFolders(injector, playlistId, moves);
    };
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
