import {
    DestroyRef,
    type Signal,
    effect,
    inject,
    untracked,
} from '@angular/core';
import {
    PLAYBACK_SOURCE_SEARCH,
    type PlaybackSourceSearch,
} from '../playback-diagnostic-panel/playback-source-search';

/** How long a dropped stream may take to start reconnecting. */
export const EMBEDDED_MPV_DROP_GRACE_MS = 3000;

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
    let pending: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
        const next = state();
        if (next === last) {
            return;
        }
        const wasPlaying = last === 'playing';
        last = next;
        if (pending) clearTimeout(pending);
        pending = null;
        if (next === 'other' || !untracked(isMain)) {
            return;
        }
        if (next === 'playing') {
            untracked(() => search.onPlaybackStarted());
        } else if (wasPlaying) {
            // A stream that played and dropped usually comes back: the
            // engine's own reconnect gets its chance before a search.
            pending = setTimeout(
                () => search.onPlaybackFailed(),
                EMBEDDED_MPV_DROP_GRACE_MS
            );
        } else {
            untracked(() => search.onPlaybackFailed());
        }
    });
    inject(DestroyRef).onDestroy(() => pending && clearTimeout(pending));
    return search;
}
