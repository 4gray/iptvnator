import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import type {
    StalkerSeason,
    StalkerVodSeriesEpisode,
    StalkerVodSeriesSeason,
    StalkerVodSource,
} from './models';
import type { StalkerFavoritePlaybackResolver } from './stalker-favorite-playback.service';
import type { StalkerSearchContentType } from './stalker-search-page';
import { normalizeStalkerEntityIdAsNumber } from './stalker-vod.utils';
import {
    mapRegularSeriesEpisodes,
    mapRegularSeriesSeasons,
    mapVodSeriesEpisodes,
    mapVodSeriesSeasonsToVm,
} from '@iptvnator/portal/stalker/client';
import { fetchStalkerSeriesPages } from './stalker-series-pagination';
import {
    executeStalkerRequest,
    sortByNumericValue,
    sortVodSeriesSeasonsByNumber,
    type StalkerRequestDeps,
} from './stores/utils';

export async function lazyVodSeriesEpisodes(
    deps: StalkerRequestDeps,
    playlist: PlaylistMeta,
    item: UnifiedCollectionItem,
    id: string,
    type: StalkerSearchContentType,
    signal: AbortSignal
) {
    const parentId = normalizeStalkerEntityIdAsNumber(id);
    const params = { action: 'get_ordered_list', movie_id: id, type };
    const seasons = await fetchStalkerSeriesPages<StalkerVodSeriesSeason>(
        (p) =>
            executeStalkerRequest(
                deps,
                playlist,
                { ...params, p },
                { silent: true }
            ),
        () => !signal.aborted
    );
    const mapped = mapVodSeriesSeasonsToVm(
        sortVodSeriesSeasonsByNumber(
            seasons.filter((season) => season.is_season === true)
        ),
        item.name,
        id
    );
    for (const season of mapped) {
        season.episodes = (
            await fetchStalkerSeriesPages<StalkerVodSeriesEpisode>(
                (p) =>
                    executeStalkerRequest(
                        deps,
                        playlist,
                        {
                            ...params,
                            movie_id: season.video_id,
                            season_id: season.id,
                            p,
                        },
                        { silent: true }
                    ),
                () => !signal.aborted
            )
        ).filter((episode) => episode.is_episode === true);
    }
    return mapVodSeriesEpisodes(mapped, {
        parentSeriesId: parentId ?? id,
        activityParentSeriesId: id,
        fallbackPoster: item.posterUrl ?? undefined,
    });
}

export async function catalogSeriesEpisodes(
    deps: StalkerRequestDeps,
    favorites: Pick<StalkerFavoritePlaybackResolver, 'metadata'>,
    playlist: PlaylistMeta,
    item: UnifiedCollectionItem,
    id: string,
    type: StalkerSearchContentType,
    signal: AbortSignal,
    options?: { refreshEmbedded?: boolean }
) {
    const original = item.stalkerItem as StalkerVodSource;
    const embedded = type === 'vod';
    const params = { action: 'get_ordered_list', movie_id: id, type };
    const rows = embedded
        ? []
        : await fetchStalkerSeriesPages<StalkerSeason>(
              (p) =>
                  executeStalkerRequest(
                      deps,
                      playlist,
                      { ...params, p },
                      { silent: true }
                  ),
              () => !signal.aborted
          );
    let series = original;
    if (
        embedded &&
        (options?.refreshEmbedded ||
            !Array.isArray(original?.series) ||
            original.series.length === 0)
    ) {
        const reference = {
            ...original,
            info: original?.info ?? undefined,
            is_series: original?.is_series ?? undefined,
            id,
            favoriteContentType: type,
        } as const;
        series = options?.refreshEmbedded
            ? await favorites.metadata(playlist, reference, signal)
            : await favorites.metadata(playlist, reference);
    }
    signal.throwIfAborted();
    const seasons = mapRegularSeriesSeasons(
        embedded ? series : null,
        sortByNumericValue(rows)
    );
    return mapRegularSeriesEpisodes(
        seasons,
        item.posterUrl ?? undefined,
        item.name,
        id,
        embedded ? 'embedded' : 'regular'
    );
}
