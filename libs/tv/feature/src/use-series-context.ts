import { useEffect } from 'preact/hooks';
import { recoverSeriesContext } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

export function useSeriesContext(tv: TvModel) {
    useEffect(() => {
        const parents = [
            ...tv.home,
            ...tv.catalog.items,
            ...tv.favoriteItems(),
            tv.selected,
        ];
        const local = tv.repo.current!.data;
        if (recoverSeriesContext(local, parents) === local) return;
        void tv
            .update((data) => recoverSeriesContext(data, parents))
            .catch(() => undefined);
    }, [
        tv.home,
        tv.catalog.items,
        tv.selected,
        tv.data.history,
        tv.data.favorites,
        tv.favoritesSync.projectionEntries,
        tv.data.favoritesMode,
        tv.data.positions,
    ]);
}
