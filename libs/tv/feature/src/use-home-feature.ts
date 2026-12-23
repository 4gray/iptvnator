import { useMemo, useState } from 'preact/hooks';
import {
    continueWatching,
    recentChannels,
    seriesForEpisode,
    withSeriesContext,
    type Media,
} from '@iptvnator/tv/util';
import { storedMediaPoster } from '@iptvnator/tv/data-access';
import type { TvModel } from './use-tv';

/**
 * The featured title follows the Home card in focus. The choice is kept by
 * id, so it survives source activation and detail/player return; without one
 * (or once its card is gone) the newest unfinished title is featured.
 */
export function useHomeFeature(
    tv: TvModel,
    lists = new Map<string, Media[]>(),
    revision = 0
) {
    const history = useMemo(
        () =>
            continueWatching(tv.data, 8, lists).map((progress) => {
                const item = withSeriesContext(
                    progress.item,
                    seriesForEpisode(progress.item, [
                        ...tv.home,
                        ...tv.favoriteItems(),
                    ])
                );
                return item === progress.item
                    ? progress
                    : { ...progress, item };
            }),
        [
            tv.data.history,
            tv.data.positions,
            tv.data.activeId,
            tv.home,
            tv.data.favorites,
            tv.data.sharedFavorites,
            tv.data.favoritesMode,
            revision,
        ]
    );
    const [selection, setSelection] = useState('');
    const chosen = history.find((p) => p.item.id === selection);
    const other =
        selection && !chosen
            ? [
                  ...tv.favoriteItems(),
                  ...tv.home,
                  ...recentChannels(tv.data),
              ].find((m) => m.id === selection)
            : undefined;
    const progress = other ? undefined : (chosen ?? history[0]);
    const original =
        other ??
        progress?.item ??
        tv
            .favoriteItems()
            .find((m) => m.kind === 'movie' || m.kind === 'series') ??
        tv.favoriteItems()[0] ??
        tv.home.find((m) => m.kind === 'movie') ??
        tv.home[0];
    const parent =
        original &&
        seriesForEpisode(original, [...tv.home, ...tv.favoriteItems()]);
    const source = tv.data.sources.find((s) => s.id === original?.sourceId);
    const item = useMemo<Media | undefined>(() => {
        if (!original) return undefined;
        const saved = seriesForEpisode(original);
        const featured = parent ?? original;
        return {
            ...featured,
            poster: storedMediaPoster(original, source, [
                ...tv.home,
                ...tv.favoriteItems(),
            ]),
            backdrop: featured.backdrop || saved?.backdrop,
            year: featured.year || saved?.year,
            description: featured.description || saved?.description,
        };
    }, [original, parent, source]);
    return {
        item,
        progress,
        history,
        /** Media id of the featured card. */
        id: (other ?? progress?.item)?.id,
        /** Feature the Home card with this media id. */
        select: setSelection,
    };
}
export type HomeFeature = ReturnType<typeof useHomeFeature>;
