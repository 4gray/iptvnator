import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import type { CatalogGenreKey } from '@iptvnator/portal/shared/util';
import { CATALOG_INITIAL_WINDOW } from './with-selection.models';

/**
 * Genre bar selection of the movie and series catalog (#2560). The state and
 * the genre counts live in `withSelection`; a category or content-type change
 * clears the selection there.
 */
export function withCatalogGenreFilter() {
    return signalStoreFeature(
        {
            state: type<{
                genreFilter: CatalogGenreKey | null;
                visibleCount: number;
            }>(),
        },
        withMethods((store) => ({
            /** Show only items of one genre; null shows every item. */
            setGenreFilter(genre: CatalogGenreKey | null): void {
                if (store.genreFilter() === genre) return;
                patchState(store, {
                    genreFilter: genre,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },
        }))
    );
}
