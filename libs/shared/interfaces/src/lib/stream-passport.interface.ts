/**
 * Stream passport: what a stream really delivered the last time it played,
 * and how its recent starts went. Kept per source and item, so the same
 * table serves live channels now and movies or episodes later.
 */

export type StreamPassportContentType = 'live' | 'movie' | 'episode';

export interface StreamPassportKey {
    playlistId: string;
    contentType: StreamPassportContentType;
    /** The provider's id of the item inside that source. */
    itemId: string;
}

/** What the player measured once the stream had played for a while. */
export interface StreamPassportFacts {
    width: number | null;
    height: number | null;
    fps: number | null;
    videoCodec: string | null;
    audioCodec: string | null;
    /** Languages of the audio tracks, as the stream names them. */
    audioLanguages: string[];
    bitrateBps: number | null;
}

/** One attempt to start the stream. */
export interface StreamPassportStart {
    /** Unix time in milliseconds. */
    at: number;
    /** A picture appeared. */
    ok: boolean;
    /** Time to the first picture, when one appeared. */
    startMs: number | null;
    /** The stream played and then broke off. */
    dropped?: boolean;
}

export interface StreamPassport extends StreamPassportKey {
    facts: StreamPassportFacts | null;
    /** Newest last, at most {@link STREAM_PASSPORT_STARTS_KEPT}. */
    starts: StreamPassportStart[];
}

/** Starts kept per stream. */
export const STREAM_PASSPORT_STARTS_KEPT = 10;

/**
 * A change to one passport: fresh facts, a new start, or a mark that the
 * latest start broke off. Parts left out stay as stored.
 */
export interface StreamPassportUpdate extends StreamPassportKey {
    facts?: StreamPassportFacts;
    start?: StreamPassportStart;
    dropped?: boolean;
}

/** What a search for a copy that plays puts first. */
export type StreamPassportPriority = 'stable' | 'picture' | 'fast';

export const STREAM_PASSPORT_PRIORITIES: readonly StreamPassportPriority[] = [
    'stable',
    'picture',
    'fast',
];
