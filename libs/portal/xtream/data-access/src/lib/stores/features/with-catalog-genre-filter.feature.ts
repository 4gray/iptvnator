import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import { computed, type Signal } from '@angular/core';
import {
    buildCatalogGenreFacets,
    catalogCardGenreText,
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
    contentType: Signal<ContentType>,
    categoryNameById: Signal<ReadonlyMap<number, string>>
) {
    /*
     * Each card paired with the genre the bar should use for it: its own
     * provider genre, or its category name when it names none. Xtream movie
     * lists carry no per-item genre, so without this fallback the bar stays
     * hidden for movies. The fallback is display-time only; stored data and the
     * detail page (which reads its own get_vod_info genre) are untouched.
     */
    const cards = computed(() =>
        refined().map((item) => ({
            item,
            genre: catalogCardGenreText(
                item.genre,
                categoryNameById().get(Number(item.category_id))
            ),
        }))
    );
    const facets = computed(() =>
        contentType() === 'live' ? [] : buildCatalogGenreFacets(cards())
    );
    const active = computed(() => {
        const genre = genreFilter();
        return facets().some((facet) => facet.key === genre) ? genre : null;
    });
    const filtered = computed(() =>
        filterByCatalogGenre(cards(), active()).map((card) => card.item)
    );
    return { facets, active, filtered };
}
