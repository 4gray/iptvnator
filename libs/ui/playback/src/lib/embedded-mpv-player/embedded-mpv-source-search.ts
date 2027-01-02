import {
    DestroyRef,
    type Signal,
    effect,
    inject,
    untracked,
} from '@angular/core';
import type { PlayerController } from '../player-controls/player-controls.model';
import { connectStreamFactsProbe } from '../player-controls/stream-facts-probe';
import {
    PLAYBACK_SOURCE_SEARCH,
    type PlaybackSourceSearch,
} from '../playback-diagnostic-panel/playback-source-search';

/** How long a dropped stream may take to start reconnecting. */
export const EMBEDDED_MPV_DROP_GRACE_MS = 3000;

/** Reconnect attempts the engine gets before a search may take over. */
const RECONNECTS_BEFORE_SEARCH = 2;

/**
 * Whether the stream counts as failed for a source search: an error or a
 * live stream that ended, unless the engine is still on its first
 * reconnects. From the third attempt on the stream counts as lost.
 */
export function mpvStreamFailed(
    reconnectAttempt: number | undefined,
    erroredOrEnded: boolean
): boolean {
    return reconnectAttempt === undefined
        ? erroredOrEnded
        : reconnectAttempt > RECONNECTS_BEFORE_SEARCH;
}

/** What the bridge reads from the Embedded MPV player. */
export interface EmbeddedMpvSearchHost {
    readonly isPlaying: Signal<boolean>;
    readonly isErrored: Signal<boolean>;
    readonly isLiveEnded: Signal<boolean>;
    readonly reconnectInfo: Signal<{ attempt: number } | null>;
    readonly multiviewSlot: Signal<number>;
    readonly sharedControls: PlayerController;
}

function mpvSearchState(
    player: EmbeddedMpvSearchHost
): 'playing' | 'failed' | 'other' {
    if (player.isPlaying()) return 'playing';
    const lost = mpvStreamFailed(
        player.reconnectInfo()?.attempt,
        player.isErrored() || player.isLiveEnded()
    );
    return lost ? 'failed' : 'other';
}

/**
 * Tells the page's source search what Embedded MPV does with the stream, so
 * a search for a copy that plays works with this engine too. Only the main
 * player reports: a multiview tile plays another channel.
 */
export function connectEmbeddedMpvSourceSearch(
    player: EmbeddedMpvSearchHost
): PlaybackSourceSearch | null {
    const search = inject(PLAYBACK_SOURCE_SEARCH, { optional: true });
    if (!search) {
        return null;
    }
    connectStreamFactsProbe(
        () => player.sharedControls,
        () => player.multiviewSlot() === 1
    );
    let last = 'other';
    let pending: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
        const next = mpvSearchState(player);
        if (next === last) {
            return;
        }
        const wasPlaying = last === 'playing';
        last = next;
        if (pending) clearTimeout(pending);
        pending = null;
        if (next === 'other' || untracked(player.multiviewSlot) !== 1) {
            return;
        }
        if (next === 'playing') {
            untracked(() => search.onPlaybackStarted());
        } else if (wasPlaying) {
            untracked(() => search.onStreamDropped?.());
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
