import type { EnvironmentInjector } from '@angular/core';
import { FavoriteChannelFoldersService } from '@iptvnator/portal/shared/data-access';

/** Loaded with the first refresh that moved a favorite, not at startup. */
export function moveFavoriteFolders(
    injector: EnvironmentInjector,
    playlistId: string,
    moves: readonly { from: string; to: string }[]
): Promise<void> {
    return injector
        .get(FavoriteChannelFoldersService)
        .moveM3uChannels(playlistId, moves);
}
