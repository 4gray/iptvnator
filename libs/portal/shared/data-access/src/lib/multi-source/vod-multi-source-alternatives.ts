import { Signal, computed } from '@angular/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';

/**
 * Every source except the one in use, other playlists first: the error screen
 * shows only the first few, and a portal that is down takes its other
 * versions with it.
 */
export function createVodSourceAlternatives(
    sources: Signal<VodSourceDescriptor[]>
): Signal<VodSourceDescriptor[]> {
    return computed(() => {
        const activePlaylistId = sources().find(
            (source) => source.isActive
        )?.playlistId;
        const others = sources().filter((source) => !source.isActive);
        return [
            ...others.filter((s) => s.playlistId !== activePlaylistId),
            ...others.filter((s) => s.playlistId === activePlaylistId),
        ];
    });
}
