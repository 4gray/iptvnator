import { InjectionToken, type Signal } from '@angular/core';
import type { PlaybackSourceSearchOffer } from '@iptvnator/shared/interfaces';

/**
 * A search for another source of the failed live channel. The page that owns
 * the player provides it; the playback error screen offers it when present.
 */
export interface PlaybackSourceSearch {
    /** Null while the channel has no copy to try. */
    readonly searchOffer: Signal<PlaybackSourceSearchOffer | null>;
    findWorking(): void;
    /** An engine that reports outside the player's own events. */
    onPlaybackStarted(): void;
    onPlaybackFailed(): void;
}

export const PLAYBACK_SOURCE_SEARCH = new InjectionToken<PlaybackSourceSearch>(
    'PLAYBACK_SOURCE_SEARCH'
);
