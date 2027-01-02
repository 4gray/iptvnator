export type { EpgResponse } from './lib/xtream-epg-normalizer';

// Angular only needs the normalizer once the viewer requests EPG data.
export async function loadEpgNormalizer(signal?: AbortSignal) {
    const { XtreamEpgNormalizer } = await import('./lib/xtream-epg-normalizer');
    signal?.throwIfAborted();
    return new XtreamEpgNormalizer();
}
