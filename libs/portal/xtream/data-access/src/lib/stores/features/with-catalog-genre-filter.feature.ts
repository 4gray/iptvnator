import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import { computed, type Signal } from '@angular/core';
import {
    buildCatalogGenreFacets,
    type CatalogGenreKey,
    filterByCatalogGenre,
} from '@iptvnator/portal/shared/util';
import type { ContentType } from '../../xtream-state';
import {
    CATALOG_INITIAL_WINDOW,
    type XtreamSelectionItem,
} from './with-selection.models';

/**
 * Genre bar selection of the movie and series catalog (#2560). The state
 * lives in `withSelection`; a content-type change clears it there.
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

/**
 * Genre counts of the refined list and the list narrowed to the chosen
 * genre. The choice survives category changes and detail round trips; a list
 * that does not name it shows every item and the bar shows "All".
 */
export function createCatalogGenreState(
    refined: Signal<XtreamSelectionItem[]>,
    genreFilter: Signal<CatalogGenreKey | null>,
    contentType: Signal<ContentType>
) {
    const facets = computed(() =>
        contentType() === 'live' ? [] : buildCatalogGenreFacets(refined())
    );
    const active = computed(() => {
        const genre = genreFilter();
        return facets().some((facet) => facet.key === genre) ? genre : null;
    });
    const filtered = computed(() => filterByCatalogGenre(refined(), active()));
    return { facets, active, filtered };
}
