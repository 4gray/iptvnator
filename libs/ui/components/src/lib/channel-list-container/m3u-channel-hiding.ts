import { inject, Injector } from '@angular/core';
import { Store } from '@ngrx/store';
import {
    ChannelVisibilityService,
    selectPlaylistEntities,
} from '@iptvnator/m3u-state';
import {
    channelHiddenTest,
    m3uChannelIdentity,
    type Channel,
} from '@iptvnator/shared/interfaces';

type Source = string | null | undefined;

/**
 * Hidden M3U channels in the lists that keep them (Favorites, Recently
 * viewed): which rows carry the mark, and the menu action that flips it.
 * A source the store has not read yet marks nothing.
 */
export function injectM3uChannelHiding() {
    // Resolved on use: the lists also render where no store is provided.
    const injector = inject(Injector);
    const entities = inject(Store, { optional: true })?.selectSignal?.(
        selectPlaylistEntities
    );
    const isHidden = (
        playlistId: Source,
        channel: Channel | null | undefined
    ): boolean => {
        if (!playlistId || !channel) return false;
        const state = entities?.()?.[playlistId]?.channelVisibility;
        return channelHiddenTest(state)?.(m3uChannelIdentity(channel)) ?? false;
    };

    return {
        isHidden,
        toggle(playlistId: Source, channel: Channel | null | undefined): void {
            if (!playlistId || !channel) return;
            void injector
                .get(ChannelVisibilityService)
                .setChannelHidden(
                    playlistId,
                    m3uChannelIdentity(channel),
                    !isHidden(playlistId, channel)
                );
        },
    };
}
