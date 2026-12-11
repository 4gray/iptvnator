import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

/** First bytes and Content-Type of a stream response, after redirects. */
export interface StreamHead {
    readonly head?: Uint8Array;
    readonly contentType?: string;
}

export type StreamHeadReader = (
    playback: ResolvedPortalPlayback,
    signal: AbortSignal
) => Promise<StreamHead | null>;
