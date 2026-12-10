import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked,
    type Signal,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    buildXtreamCollectionUid,
    isPortalPlaybackWatched,
    PORTAL_PLAYBACK_POSITIONS,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { normalizeStalkerEntityIdAsNumber } from '@iptvnator/portal/stalker/data-access';
import { personalScopeGeneration } from '@iptvnator/services/profiles';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    foldSearchText,
    isCatalogUnavailable,
    isStalkerSeriesItem,
    type PlaybackPositionData,
    type PlaylistMeta,
    type StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    loadDashboardPlaybackPositions,
    newestDashboardStalkerSeriesPosition,
    playbackPositionMapKey,
    seriesPlaybackPositionMapKey,
    type DashboardPlaybackPositionMaps,
} from './dashboard-playback-positions';
import { classifyDashboardSeries } from './dashboard-series-continuation.util';
import {
    ambiguousDashboardStalkerSeriesParents,
    createDashboardSeriesEpisodesRequest,
    dashboardSeriesEpisodesRequestKey,
    type DashboardSeriesEpisodesRequest,
} from './dashboard-series-episodes-request';
import { DashboardSeriesEpisodesService } from './dashboard-series-episodes.service';

const PREVIEW_LENGTH = 8;
const PREVIEW_LOOKUPS = 12;
const PAGE_LOOKUPS = 20;

interface WatchedHistoryOptions {
    readonly items: Signal<readonly UnifiedCollectionItem[]>;
    readonly active: Signal<boolean>;
    readonly expanded: Signal<boolean>;
    readonly page: Signal<number>;
    readonly searchTerm?: Signal<string>;
}

interface HistorySeries {
    readonly request: DashboardSeriesEpisodesRequest;
    readonly newest: PlaybackPositionData;
    readonly positions: readonly PlaybackPositionData[];
    readonly checkOtherCatalogs: boolean;
}

interface HistoryCandidate {
    readonly item: UnifiedCollectionItem;
    /** An absent series is a movie whose position already says it is watched. */
    readonly series?: HistorySeries;
}

/** Episode-keyed history rows shown under their series, by shown item. */
const historyRows = new WeakMap<UnifiedCollectionItem, UnifiedCollectionItem>();

/**
 * The history row behind a Watched title. An old row that names an episode
 * shows under its series' identity; removing it must name the row itself.
 */
export function watchedHistoryRow(
    item: UnifiedCollectionItem
): UnifiedCollectionItem {
    return historyRows.get(item) ?? item;
}

function seriesShownAs(
    item: UnifiedCollectionItem,
    parentId: number
): UnifiedCollectionItem {
    // The row's content ID and identity name the episode; drop them so a
    // favorite or list resolves the parent series by its provider ID.
    const shown: UnifiedCollectionItem = {
        ...item,
        contentId: undefined,
        favoriteId: undefined,
        xtreamIdentity: undefined,
        xtreamId: parentId,
        uid: buildXtreamCollectionUid(item.playlistId, 'series', parentId),
    };
    historyRows.set(shown, item);
    return shown;
}

function watchedCandidates(
    items: readonly UnifiedCollectionItem[],
    playback: DashboardPlaybackPositionMaps,
    playlists: ReadonlyMap<string, PlaylistMeta>
): HistoryCandidate[] {
    const candidates: HistoryCandidate[] = [];
    const seen = new Set<string>();
    const ambiguousParents = ambiguousDashboardStalkerSeriesParents(items);
    for (const item of items) {
        const id =
            item.sourceType === 'stalker'
                ? normalizeStalkerEntityIdAsNumber(item.stalkerId)
                : item.xtreamId;
        if (id == null) continue;

        const series =
            item.contentType === 'series' ||
            (item.sourceType === 'stalker' &&
                isStalkerSeriesItem(item.stalkerItem as StalkerPortalItem));
        if (!series) {
            if (
                isPortalPlaybackWatched(
                    playback.byContent.get(
                        playbackPositionMapKey(item.playlistId, id, 'vod')
                    )
                )
            ) {
                candidates.push({ item });
            }
            continue;
        }

        // Some old history rows name an episode rather than its series.
        // A matching parent still wins when the two ID spaces overlap.
        const parentKey = seriesPlaybackPositionMapKey(item.playlistId, id);
        const indexedNewest =
            playback.newestBySeries.get(parentKey) ??
            playback.byContent.get(
                playbackPositionMapKey(item.playlistId, id, 'episode')
            );
        const parentId = indexedNewest?.seriesXtreamId;
        if (!indexedNewest || parentId == null) continue;
        const request = createDashboardSeriesEpisodesRequest(
            item,
            playlists.get(item.playlistId),
            parentId
        );
        if (!request) continue;
        const key = dashboardSeriesEpisodesRequestKey(request);
        if (seen.has(key)) continue;
        const resolvedKey = seriesPlaybackPositionMapKey(
            item.playlistId,
            parentId
        );
        const latest =
            playback.newestBySeries.get(resolvedKey) ?? indexedNewest;
        const positions = playback.episodesBySeries.get(resolvedKey) ?? [
            latest,
        ];
        const newest =
            request.provider === 'stalker'
                ? newestDashboardStalkerSeriesPosition(
                      playback,
                      item.playlistId,
                      parentId,
                      request.item.stalkerId,
                      request.item.stalkerItem as StalkerPortalItem | undefined
                  )
                : latest;
        if (!newest) continue;
        const checkOtherCatalogs =
            request.provider === 'stalker' &&
            !newest.activityIdentity &&
            ambiguousParents.has(resolvedKey);
        if (
            !isPortalPlaybackWatched(newest) &&
            newest.seasonNumber !== 0 &&
            !(checkOtherCatalogs && positions.some(isPortalPlaybackWatched))
        ) {
            continue;
        }
        seen.add(key);
        candidates.push({
            item:
                item.sourceType === 'xtream' && parentId !== id
                    ? seriesShownAs(item, parentId)
                    : item,
            series: { request, newest, positions, checkOtherCatalogs },
        });
    }
    return candidates;
}

/** The history owns its projection and lookup budget; the dashboard shares only the catalog cache. */
export function createWatchedHistory(options: WatchedHistoryOptions) {
    const destroyRef = inject(DestroyRef);
    const positions = inject(PORTAL_PLAYBACK_POSITIONS);
    const catalogs = inject(DashboardSeriesEpisodesService);
    const playlists = inject(Store).selectSignal(selectAllPlaylistsMeta);
    const consumer = {};
    const history = computed(() =>
        options.active()
            ? options
                  .items()
                  .filter(
                      (item) =>
                          item.sourceType !== 'm3u' &&
                          item.contentType !== 'live' &&
                          !isCatalogUnavailable(item)
                  )
            : []
    );
    const playlistIds = computed(
        () => [...new Set(history().map((item) => item.playlistId))].sort(),
        {
            equal: (a, b) =>
                a.length === b.length &&
                a.every((id, index) => id === b[index]),
        }
    );
    const invalidation = signal(0);
    const refresh = () => invalidation.update((revision) => revision + 1);
    const batch = signal<{
        ids: readonly string[];
        playback: DashboardPlaybackPositionMaps;
        round: number;
    } | null>(null);
    let round = 0;

    effect((onCleanup) => {
        const ids = playlistIds();
        const revision = invalidation();
        const generation = personalScopeGeneration();
        if (!ids.length) {
            batch.set(null);
            return;
        }
        let current = true;
        onCleanup(() => {
            current = false;
        });
        void loadDashboardPlaybackPositions(positions, ids, history()).then(
            (playback) => {
                if (
                    current &&
                    playlistIds() === ids &&
                    invalidation() === revision &&
                    personalScopeGeneration() === generation
                ) {
                    batch.set({ ids, playback, round: ++round });
                }
            }
        );
    });

    destroyRef.onDestroy(observeActivityChanges(refresh));
    const resetForProfile = () => {
        batch.set(null);
        refresh();
    };
    window.addEventListener('iptvnator-history-changed', refresh);
    window.addEventListener('iptvnator-profile-switched', resetForProfile);
    destroyRef.onDestroy(() => {
        window.removeEventListener('iptvnator-history-changed', refresh);
        window.removeEventListener(
            'iptvnator-profile-switched',
            resetForProfile
        );
    });

    const loaded = computed(() => {
        const value = batch();
        return value?.ids === playlistIds() ? value : null;
    });
    const candidates = computed(() => {
        const value = loaded();
        return value
            ? watchedCandidates(
                  history(),
                  value.playback,
                  new Map(
                      playlists().map((playlist) => [playlist._id, playlist])
                  )
              )
            : [];
    });
    const state = computed(() => {
        const confirmed: UnifiedCollectionItem[] = [];
        const requests: DashboardSeriesEpisodesRequest[] = [];
        const full = options.expanded();
        const limit = full ? options.page() * PAGE_LOOKUPS : PREVIEW_LOOKUPS;
        let pending = false;
        let hasMore = false;
        const query = full
            ? foldSearchText(options.searchTerm?.().trim() ?? '')
            : '';
        const all = candidates();
        const scheduled = new Set<string>();
        for (const candidate of all) {
            if (query && !foldSearchText(candidate.item.name).includes(query))
                continue;
            if (candidate.series) {
                const { request, checkOtherCatalogs } = candidate.series;
                // A title filter must not hide a sibling catalog needed to
                // attribute unscoped progress. Count dependencies in the budget.
                const related = [request];
                if (checkOtherCatalogs && request.provider === 'stalker') {
                    for (const other of history()) {
                        if (
                            other.sourceType !== 'stalker' ||
                            other.playlistId !== request.playlistId
                        )
                            continue;
                        const sibling = createDashboardSeriesEpisodesRequest(
                            other,
                            request.playlist,
                            request.seriesId
                        );
                        if (
                            sibling?.provider === 'stalker' &&
                            sibling.playlistId === request.playlistId &&
                            sibling.seriesId === request.seriesId &&
                            sibling.mode !== request.mode &&
                            !related.some(
                                (entry) =>
                                    dashboardSeriesEpisodesRequestKey(entry) ===
                                    dashboardSeriesEpisodesRequestKey(sibling)
                            )
                        )
                            related.push(sibling);
                    }
                }
                const needed = related.filter(
                    (entry) =>
                        !scheduled.has(dashboardSeriesEpisodesRequestKey(entry))
                );
                if (requests.length + needed.length > limit) {
                    hasMore = true;
                    continue;
                }
                const episodes = catalogs.get(request);
                const result = classifyDashboardSeries({
                    ...candidate.series,
                    episodes,
                    otherStalkerCatalogs: candidate.series.checkOtherCatalogs
                        ? catalogs.getOtherStalkerCatalogs(request)
                        : undefined,
                });
                const stale =
                    result.continuation.kind === 'unknown' &&
                    result.continuation.stale;
                for (const entry of needed) {
                    const key = dashboardSeriesEpisodesRequestKey(entry);
                    scheduled.add(key);
                    requests.push(
                        stale && entry === request
                            ? { ...entry, refresh: true }
                            : entry
                    );
                    const catalog = catalogs.get(entry);
                    pending ||= !catalog || catalog.status === 'loading';
                }
                if (stale && !needed.includes(request)) {
                    const index = requests.findIndex(
                        (entry) =>
                            dashboardSeriesEpisodesRequestKey(entry) ===
                            dashboardSeriesEpisodesRequestKey(request)
                    );
                    requests[index] = { ...request, refresh: true };
                }
                if (!result.fullyWatched) continue;
            }
            confirmed.push(candidate.item);
        }
        return {
            items: full ? confirmed : confirmed.slice(0, PREVIEW_LENGTH),
            pending,
            hasMore,
            requests,
        };
    });

    effect(() => {
        const value = loaded();
        const requests = state().requests;
        if (value && requests.length) {
            untracked(() => catalogs.request(requests, value.round, consumer));
        }
    });

    return {
        items: computed(() => state().items),
        loading: computed(
            () => (playlistIds().length > 0 && !loaded()) || state().pending
        ),
        hasMore: computed(() => state().hasMore),
        refresh,
    };
}
