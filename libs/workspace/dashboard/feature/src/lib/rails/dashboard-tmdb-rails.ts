import { effect, untracked } from '@angular/core';
import { keepChosenSourcesChecked } from '@iptvnator/portal/shared/data-access';
import type {
    CatalogTitleMatch,
    DashboardRailsSettings,
} from '@iptvnator/shared/interfaces';

/**
 * What the TMDB rails' loading reads from the dashboard; the rails
 * component satisfies it structurally, so the gate and its effects live
 * here rather than in that (already oversized) component.
 */
export interface DashboardTmdbRailsHost {
    readonly dashboardRails: () => Pick<
        DashboardRailsSettings,
        'tmdbTrending' | 'tmdbRecommendations'
    >;
    readonly languageTick: () => unknown;
    readonly data: {
        readonly globalFavoritesLoaded: () => boolean;
        readonly continueWatchingSettled: () => boolean;
        readonly globalRecentVodItems: () => unknown;
        readonly playbackPositions$: () => unknown;
        readonly globalFavoriteItems: () => unknown;
        readonly playlists: () => unknown;
    };
    readonly trendingService: { load(): Promise<void> };
    readonly recommendationsService: {
        load(): Promise<void>;
        /** Muted watched titles and dismissed cards; a change re-runs the load. */
        readonly preferencesSignature?: () => unknown;
    };
}

/**
 * Whether a TMDB rail may start loading. Its batched title match
 * (`DB_MATCH_TITLES`) holds the single-threaded DB worker for seconds per
 * common word on a large catalog, so it waits until the dashboard's own
 * reads are through: the favorites, and the per-playlist playback positions
 * that Continue Watching and the hero gate on. A match issued before those
 * positions queues them behind it and keeps both skeletons up for as long
 * as the match runs.
 */
function shouldLoadTmdbRail(
    enabled: boolean,
    host: Pick<DashboardTmdbRailsHost, 'data'>
): boolean {
    return (
        enabled &&
        host.data.globalFavoritesLoaded() &&
        host.data.continueWatchingSettled()
    );
}

/** Starts the TMDB rails' loads when allowed. Call from an injection context. */
export function connectDashboardTmdbRails(host: DashboardTmdbRailsHost): void {
    // Trending rail: needs the TMDB opt-in and the Electron DB worker. The
    // language (localized titles) and the playlist set (library matches)
    // are tracked so a change re-runs the load; the service skips no-ops.
    effect(() => {
        if (!shouldLoadTmdbRail(host.dashboardRails().tmdbTrending, host)) {
            return;
        }
        host.data.playlists();
        host.languageTick();
        untracked(() => void host.trendingService.load());
    });

    // Recommendations rail: same gating as trending, plus tracked reads of
    // the seed source, the favorites (both feed the exclusion set) and the
    // playlist set (feeds the catalog key) so a newly watched/favorited
    // title or an imported/deleted playlist re-runs the load — the service
    // keys loads by seed + exclusion + catalog set and skips no-ops.
    effect(() => {
        if (
            !shouldLoadTmdbRail(host.dashboardRails().tmdbRecommendations, host)
        ) {
            return;
        }
        host.data.globalRecentVodItems();
        // Positions can arrive after the history and identify parent series.
        host.data.playbackPositions$();
        host.data.globalFavoriteItems();
        host.data.playlists();
        host.recommendationsService.preferencesSignature?.();
        // Language feeds the service's load key (localized payloads)
        host.languageTick();
        untracked(() => void host.recommendationsService.load());
    });
}

interface MatchedRail {
    readonly items: () => readonly { match: CatalogTitleMatch | null }[];
    readonly candidates: () => readonly CatalogTitleMatch[];
}

/**
 * Checks the sources the visible TMDB cards open, so that a card moves off
 * one that does not answer. Nothing is asked before a rail has its matches,
 * which come after the dashboard's own reads. Call from an injection context.
 */
export function keepDashboardTmdbSourcesChecked(
    rails: DashboardTmdbRailsHost['dashboardRails'],
    trending: MatchedRail,
    recommendations: MatchedRail
): void {
    const shown = () => [
        ...(rails().tmdbTrending ? [trending] : []),
        ...(rails().tmdbRecommendations ? [recommendations] : []),
    ];
    keepChosenSourcesChecked({
        chosen: () =>
            shown()
                .reduce<(CatalogTitleMatch | null)[]>(
                    (all, rail) =>
                        all.concat(rail.items().map(({ match }) => match)),
                    []
                )
                .filter((match) => match !== null),
        candidates: () =>
            shown().reduce<CatalogTitleMatch[]>(
                (all, rail) => all.concat(rail.candidates()),
                []
            ),
    });
}
