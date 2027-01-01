import { computed, type Signal } from '@angular/core';
import { injectChannelVisibility } from '@iptvnator/m3u-state';
import type { ParentSelectionStoreLike } from './with-selection.models';
import {
    visibleXtreamLiveCategories,
    visibleXtreamLiveStreams,
} from './xtream-channel-visibility';

/**
 * The open source's live streams and categories without the ones the user
 * hid one by one; hidden categories are the store's own concern.
 */
export function injectVisibleXtreamLive(
    store: Pick<ParentSelectionStoreLike, 'liveStreams' | 'liveCategories'> & {
        readonly currentPlaylist: Signal<{ readonly id: string } | null>;
    }
) {
    const visibility = injectChannelVisibility(
        () => store.currentPlaylist()?.id
    );
    return {
        streams: computed(() =>
            visibleXtreamLiveStreams(
                store.liveStreams?.() || [],
                store.liveCategories?.() || [],
                visibility()
            )
        ),
        categories: computed(() =>
            visibleXtreamLiveCategories(
                store.liveCategories?.() || [],
                visibility()
            )
        ),
    };
}
