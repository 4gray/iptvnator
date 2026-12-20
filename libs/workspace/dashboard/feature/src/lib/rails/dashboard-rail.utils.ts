import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { isPortalAccountPlaylist } from '@iptvnator/shared/interfaces';
import {
    buildCollectionViewState,
    COLLECTION_VIEW_STATE_KEY,
    CollectionContentType,
} from '@iptvnator/portal/shared/util';
import type {
    DashboardRailAction,
    DashboardRailCard,
    DashboardRailLayout,
} from './dashboard-rail.component';
import type { DashboardRailsSettings } from '@iptvnator/shared/interfaces';

// Cap dashboard rails at 20 items. Users get ~3x what's visible at once,
// the DOM stays cheap, and the "Manage all" link is one click away for the
// full list. Matches the single-rail density of Netflix / Apple TV+.
export const RAIL_ITEM_LIMIT = 20;

// Six placeholder slots per skeleton rail fills a typical viewport without
// taking the whole page. Mirrors the recently-added skeleton density.
export const SKELETON_CARDS_PER_RAIL = [1, 2, 3, 4, 5, 6] as const;
export const SKELETON_RAILS = [1, 2, 3] as const;

export type DashboardSourceActionId =
    | 'refresh'
    | 'playlist-info'
    | 'account-info'
    | 'remove';

export function buildDashboardSourceActions(
    playlist: PlaylistMeta,
    canRefresh: boolean
): DashboardRailAction[] {
    const actions: DashboardRailAction[] = [];

    if (canRefresh) {
        actions.push({
            id: 'refresh',
            icon: 'sync',
            labelKey: playlist.serverUrl
                ? 'HOME.PLAYLISTS.REFRESH_XTREAM'
                : 'HOME.PLAYLISTS.REFRESH',
        });
    }

    actions.push({
        id: 'playlist-info',
        icon: 'edit',
        labelKey: 'HOME.PLAYLISTS.SHOW_DETAILS',
    });

    if (isPortalAccountPlaylist(playlist)) {
        actions.push({
            id: 'account-info',
            icon: 'person',
            labelKey: 'WORKSPACE.SHELL.ACCOUNT_INFO',
        });
    }

    actions.push({
        id: 'remove',
        icon: 'delete',
        labelKey: 'HOME.PLAYLISTS.REMOVE',
        destructive: true,
        separatorBefore: true,
    });

    return actions;
}

export type DashboardContinueWatchingActionId =
    | 'resume'
    | 'mark-watched'
    | 'remove-from-history';

/**
 * ⋮ menu for Continue Watching cards (issue #1441). The default card click is
 * detail-only (movie-like); the explicit Resume action carries the one-shot
 * auto-play handoff instead. Reuses existing translation keys so no new
 * strings are needed across the language files.
 */
export function buildDashboardContinueWatchingActions(options: {
    canResume: boolean;
    canMarkWatched: boolean;
}): DashboardRailAction[] {
    const actions: DashboardRailAction[] = [];

    if (options.canResume) {
        actions.push({
            id: 'resume',
            icon: 'play_arrow',
            labelKey: 'XTREAM.RESUME_EPISODE',
        });
    }

    if (options.canMarkWatched) {
        actions.push({
            id: 'mark-watched',
            icon: 'check_circle',
            labelKey: 'XTREAM.MARK_WATCHED',
        });
    }

    actions.push({
        id: 'remove-from-history',
        icon: 'delete',
        labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        destructive: true,
        separatorBefore: actions.length > 0,
    });

    return actions;
}

/**
 * ⋮ / right-click menu for "Recently watched live TV" cards. A channel has
 * nothing to resume or mark watched, so its one action is the same
 * "Remove from history" Continue Watching cards end with.
 */
export function buildDashboardRecentLiveActions(): DashboardRailAction[] {
    return [
        {
            id: 'remove-from-history',
            icon: 'delete',
            labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
            destructive: true,
        },
    ];
}

export function liveRailTitleKeyForSource(
    source: 'favorites' | 'recent'
): string {
    return source === 'favorites'
        ? 'WORKSPACE.DASHBOARD.LIVE_FAVORITES'
        : 'WORKSPACE.DASHBOARD.RECENTLY_WATCHED_LIVE_TV';
}

export function buildDashboardCollectionViewState(
    selectedContentType: CollectionContentType
): Record<string, unknown> {
    return {
        [COLLECTION_VIEW_STATE_KEY]: buildCollectionViewState({
            selectedContentType,
        }),
    };
}

export function buildDashboardRailSeeAllState(
    cards: readonly Pick<DashboardRailCard, 'contentType'>[],
    fallbackContentType: CollectionContentType = 'movie'
): Record<string, unknown> {
    const firstContentType =
        cards.find(
            (
                card
            ): card is Pick<DashboardRailCard, 'contentType'> & {
                contentType: CollectionContentType;
            } =>
                card.contentType === 'live' ||
                card.contentType === 'movie' ||
                card.contentType === 'series'
        )?.contentType ?? fallbackContentType;

    return buildDashboardCollectionViewState(firstContentType);
}

type DashboardRecentRailSettings = Pick<
    DashboardRailsSettings,
    'continueWatching' | 'recentlyWatchedLive'
>;
type DashboardLiveFavoriteRailSettings = Pick<
    DashboardRailsSettings,
    'liveFavorites'
>;

export interface DashboardRecentContentSkeletonInput {
    readonly continueWatchingCount: number;
    /**
     * Continue Watching waits for the history and, to tell finished titles
     * apart, for their playback positions; the live rail only for the history.
     */
    readonly continueWatchingLoading: boolean;
    readonly globalRecentLoading: boolean;
    readonly recentLiveCount: number;
}

export function shouldShowRecentContentSkeleton(
    rails: DashboardRecentRailSettings,
    input: DashboardRecentContentSkeletonInput
): boolean {
    return (
        (rails.continueWatching &&
            input.continueWatchingLoading &&
            input.continueWatchingCount === 0) ||
        (rails.recentlyWatchedLive &&
            input.globalRecentLoading &&
            input.recentLiveCount === 0)
    );
}

/**
 * The recent-content skeleton holds the place of the recent rail it waits
 * for: Continue Watching (posters) while that rail is still loading with no
 * cards, recently watched live (channel cards) otherwise.
 */
export function recentContentSkeletonLayout(
    rails: DashboardRecentRailSettings,
    input: DashboardRecentContentSkeletonInput
): DashboardRailLayout {
    return rails.continueWatching &&
        input.continueWatchingLoading &&
        input.continueWatchingCount === 0
        ? 'cover'
        : 'channel';
}

export interface DashboardLiveFavoritesSkeletonInput {
    readonly globalFavoritesLoading: boolean;
}

export function shouldShowLiveFavoritesSkeleton(
    rails: DashboardLiveFavoriteRailSettings,
    input: DashboardLiveFavoritesSkeletonInput
): boolean {
    return rails.liveFavorites && input.globalFavoritesLoading;
}
