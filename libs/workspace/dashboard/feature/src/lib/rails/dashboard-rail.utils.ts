import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { isPortalAccountPlaylist } from '@iptvnator/shared/interfaces';
import { favoriteIcon } from '@iptvnator/ui/components/app-icons';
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
    'refresh' | 'playlist-info' | 'account-info' | 'remove';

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
    'resume' | 'mark-watched' | 'remove-from-history';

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

export type DashboardRecentLiveActionId =
    'open-in-source' | 'toggle-favorite' | 'remove-from-history';

/**
 * ⋮ / right-click menu for "Recently watched live TV" cards. The card itself
 * plays the channel inside its source's history; the menu adds the way to
 * its place in the source, the favorite toggle, and, set apart, the same
 * destructive "Remove from history" Continue Watching cards end with.
 * `openInSourceName` is null when the channel cannot be located in its
 * source (Stalker radio, rows without an id); the entry is left out then.
 */
export function buildDashboardRecentLiveActions(options: {
    openInSourceName: string | null;
    isFavorite: boolean;
}): DashboardRailAction[] {
    const actions: DashboardRailAction[] = [];

    if (options.openInSourceName !== null) {
        actions.push({
            id: 'open-in-source',
            icon: 'open_in_new',
            labelKey: 'PORTALS.VIEW_IN_PORTAL_TOOLTIP',
            labelParams: { name: options.openInSourceName },
        });
    }

    actions.push(
        {
            id: 'toggle-favorite',
            icon: favoriteIcon(options.isFavorite),
            labelKey: options.isFavorite
                ? 'CHANNELS.REMOVE_FAVORITE'
                : 'CHANNELS.ADD_FAVORITE',
        },
        {
            id: 'remove-from-history',
            icon: 'delete',
            labelKey: 'WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
            destructive: true,
            separatorBefore: true,
        }
    );

    return actions;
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

export interface DashboardFavoritesStandbyInput {
    /** Every rail's data has loaded (favorites, history, Xtream arrivals). */
    readonly dashboardReady: boolean;
    readonly favoriteCount: number;
}

/**
 * Nothing saved yet while a favorites rail is on: one standby strip stands
 * in for both favorites rails. It waits until every rail has its data: a
 * saved favorite never flashes the empty strip, and no rail appears above
 * it afterwards and moves it (launch journey layout shift).
 */
export function shouldShowFavoritesStandby(
    rails: Pick<
        DashboardRailsSettings,
        'liveFavorites' | 'favoriteMoviesAndSeries'
    >,
    input: DashboardFavoritesStandbyInput
): boolean {
    return (
        (rails.liveFavorites || rails.favoriteMoviesAndSeries) &&
        input.dashboardReady &&
        input.favoriteCount === 0
    );
}
