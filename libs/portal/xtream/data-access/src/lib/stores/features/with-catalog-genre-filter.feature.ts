import {
    patchState,
    signalStoreFeature,
    type,
    withMethods,
} from '@ngrx/signals';
import { computed, inject, type Signal } from '@angular/core';
import {
    buildCatalogGenreFacets,
    catalogItemGenreText,
    type CatalogGenreKey,
    filterByCatalogGenre,
    type CatalogGenreTextReader,
} from '@iptvnator/portal/shared/util';
import type { ContentType } from '../../xtream-state';
import { XtreamMovieGenresService } from '../xtream-movie-genres.service';
import type { CatalogVersions } from './with-catalog-versions.feature';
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
    { cards, versions }: CatalogGenreSource,
    genreFilter: Signal<CatalogGenreKey | null>,
    contentType: Signal<ContentType>
) {
    const movieGenres = inject(XtreamMovieGenresService);
    const textOf = computed(() => {
        const lookedUp =
            contentType() === 'vod' ? movieGenres.genreTextOf() : null;
        return lookedUp
            ? movieGenreReader(lookedUp, versions())
            : catalogItemGenreText;
    });
    const facets = computed(() =>
        contentType() === 'live'
            ? []
            : buildCatalogGenreFacets(cards(), textOf())
    );
    const active = computed(() => {
        const genre = genreFilter();
        return facets().some((facet) => facet.key === genre) ? genre : null;
    });
    const filtered = computed(() =>
        filterByCatalogGenre(cards(), active(), textOf())
    );
    return { facets, active, filtered };
}

interface CatalogGenreSource {
    readonly cards: Signal<XtreamSelectionItem[]>;
    readonly versions: Signal<CatalogVersions>;
}

/**
 * The provider's genre wins; a movie listed without one takes what TMDB
 * named, for a grouped card from the first of its versions that has any.
 */
function movieGenreReader(
    lookedUp: (xtreamId: number) => string | null,
    versions: CatalogVersions
): CatalogGenreTextReader {
    return (item) => {
        const provided = catalogItemGenreText(item);
        if (provided) return provided;
        const movie = item as XtreamSelectionItem;
        const id = Number(movie.xtream_id ?? movie.stream_id);
        const own = lookedUp(id);
        if (own) return own;
        for (const version of versions.get(id) ?? []) {
            const text = lookedUp(
                Number(version.xtream_id ?? version.stream_id)
            );
            if (text) return text;
        }
        return null;
    };
}
