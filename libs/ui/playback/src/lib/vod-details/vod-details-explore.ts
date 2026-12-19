import type { Signal } from '@angular/core';
import type { TmdbMatchContext } from '@iptvnator/shared/tmdb-runtime';
import type { NormalizedVodMeta } from '@iptvnator/shared/interfaces';
import { injectExploreMenuEntry } from '@iptvnator/ui/components';

/**
 * Settings → Labs → Explore on a movie's details page: the extra menu entry
 * while the lab is on, and the jump to `/workspace/explore` for this title.
 * Call in an injection context.
 */
export function injectVodExplore(host: {
    readonly tmdbMatch: Signal<TmdbMatchContext | null>;
    readonly normalizedMeta: Signal<NormalizedVodMeta>;
}) {
    return injectExploreMenuEntry(() => {
        const match = host.tmdbMatch();
        const meta = host.normalizedMeta();
        return {
            tmdbId: match?.tmdbId ?? null,
            mediaType:
                match?.identity.mediaType === 'tv' ||
                meta.tmdbMediaType === 'tv'
                    ? 'tv'
                    : 'movie',
            title: meta.title,
            year: meta.year,
        };
    });
}
