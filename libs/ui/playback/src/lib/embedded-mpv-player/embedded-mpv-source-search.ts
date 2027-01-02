import { type Signal, effect, inject, untracked } from '@angular/core';
import {
    PLAYBACK_SOURCE_SEARCH,
    type PlaybackSourceSearch,
} from '../playback-diagnostic-panel/playback-source-search';

/**
 * Tells the page's source search what Embedded MPV does with the stream, so
 * a search for a copy that plays works with this engine too. Only the main
 * player reports: a multiview tile plays another channel.
 */
export function connectEmbeddedMpvSourceSearch(
    state: Signal<'playing' | 'failed' | 'other'>,
    isMain: () => boolean
): PlaybackSourceSearch | null {
    const search = inject(PLAYBACK_SOURCE_SEARCH, { optional: true });
    if (!search) {
        return null;
    }
    let last = 'other';
    effect(() => {
        const next = state();
        if (next === last) {
            return;
        }
        last = next;
        if (next === 'other' || !untracked(isMain)) {
            return;
        }
        untracked(() =>
            next === 'playing'
                ? search.onPlaybackStarted()
                : search.onPlaybackFailed()
        );
    });
    return search;
}
