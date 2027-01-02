import { InjectionToken, type Signal } from '@angular/core';
import type {
    PlaybackSourceSearchOffer,
    StreamPassportFacts,
} from '@iptvnator/shared/interfaces';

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
    /** A stream that played broke off; the engine may still bring it back. */
    onStreamDropped?(): void;
    /** What the stream delivered, read once it has played for a while. */
    onStreamFacts?(facts: StreamPassportFacts): void;
}

export const PLAYBACK_SOURCE_SEARCH = new InjectionToken<PlaybackSourceSearch>(
    'PLAYBACK_SOURCE_SEARCH'
);
