import { useMemo } from 'preact/hooks';
import {
    activeFavorite,
    activeFavoriteMatcher,
    favoriteItems,
    favoriteProjectionEnabled,
    sharedFavoriteCounts,
} from '@iptvnator/tv/data-access';
import type { UserData } from '@iptvnator/tv/util';

function summary(data: UserData, optimized: boolean) {
    const active = optimized
        ? activeFavoriteMatcher(data)
        : (entry: UserData['sharedFavorites'][string]) =>
              activeFavorite(data, entry);
    const linked = optimized
        ? new Set(
              data.sources
                  .filter((source) => source.libraryId)
                  .map((source) => source.id)
          )
        : undefined;
    return {
        conflicts: Object.entries(data.sharedFavorites).filter(
            ([, entry]) => active(entry) && entry.record.conflict
        ),
        shareableCount: data.favorites.filter(
            (item) =>
                item.kind !== 'episode' &&
                (linked
                    ? linked.has(item.sourceId)
                    : data.sources.some(
                          (source) =>
                              source.id === item.sourceId && source.libraryId
                      ))
        ).length,
        counts: sharedFavoriteCounts(data, optimized),
    };
}

export function useFavoriteProjection(data: UserData, viewSignal: AbortSignal) {
    const optimized = favoriteProjectionEnabled();
    // Each committed repository projection has a fresh identity, including
    // profile transitions. Input/render ticks can reuse that view.
    const memo = useMemo(
        () =>
            optimized
                ? {
                      items: favoriteItems(data, true),
                      ...summary(data, true),
                  }
                : undefined,
        [data, viewSignal, optimized]
    );
    return memo
        ? { ...memo, items: () => memo.items }
        : {
              ...summary(data, false),
              items: () => favoriteItems(data, false),
          };
}
