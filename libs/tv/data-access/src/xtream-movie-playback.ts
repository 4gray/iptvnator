import {
    resolveXtreamVodPlaybackSource,
    type XtreamClient,
} from '@iptvnator/portal/xtream/client';
import type { XtreamVodDetails } from '@iptvnator/shared/interfaces';

export function resolveXtreamMoviePlayback(
    client: XtreamClient,
    details: unknown
) {
    const source = resolveXtreamVodPlaybackSource(details as XtreamVodDetails);
    if (!source) return null;
    try {
        const url =
            source.directSource ??
            client.stream('movie', source.streamId, source.containerExtension);
        const canonical = new URL(url);
        canonical.hash = '';
        return {
            streamId: source.streamId,
            url,
            canonicalUrl: canonical.href,
            direct: source.directSource !== undefined,
        };
    } catch {
        return null;
    }
}
