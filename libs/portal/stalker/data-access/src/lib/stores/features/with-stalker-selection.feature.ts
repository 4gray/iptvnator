import { inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withMethods,
    withState,
} from '@ngrx/signals';
import { TmdbEnrichmentService } from '@iptvnator/shared/tmdb-runtime';
import { StalkerVodSource } from '../../models';
import { normalizeStalkerEntityId } from '../../stalker-vod.utils';
import {
    enrichStalkerSelectionWithTmdb,
    stalkerSelectionMediaType,
} from '../stalker-tmdb-enrichment';

/**
 * Server-side order of the movie and series catalog. Portals sort only
 * newest-first (`sortby=added`) and by name ascending (`sortby=name`);
 * without `sortby` they return their own order.
 */
export type StalkerCatalogSortMode = 'date-desc' | 'name-asc' | 'provider';

export const STALKER_CATALOG_SORT_MODES: readonly StalkerCatalogSortMode[] = [
    'date-desc',
    'name-asc',
    'provider',
];

export function isStalkerCatalogSortMode(
    value: unknown
): value is StalkerCatalogSortMode {
    return STALKER_CATALOG_SORT_MODES.includes(value as StalkerCatalogSortMode);
}

/** The `sortby` value a catalog request sends, or none for provider order. */
export function stalkerCatalogSortBy(
    mode: StalkerCatalogSortMode
): 'added' | 'name' | null {
    if (mode === 'name-asc') return 'name';
    return mode === 'provider' ? null : 'added';
}

/**
 * Selection/pagination/search feature state.
 */
export interface StalkerSelectionState {
    selectedContentType: 'vod' | 'itv' | 'series' | 'radio';
    selectedCategoryId: string | null | undefined;
    selectedVodId: string | undefined;
    selectedSerialId: string | undefined;
    selectedItvId: string | undefined;
    page: number;
    searchPhrase: string;
    /** Order of movie and series pages; live and radio keep channel order. */
    contentSortMode: StalkerCatalogSortMode;
    selectedItem: StalkerVodSource | null | undefined;
    /**
     * True while the selected item's show-level TMDB match is in flight: the
     * series view keeps episode rows it would render bare as skeletons.
     */
    selectedItemTmdbPending: boolean;
}

const initialSelectionState: StalkerSelectionState = {
    selectedContentType: 'vod',
    selectedCategoryId: undefined,
    selectedVodId: undefined,
    selectedSerialId: undefined,
    selectedItvId: undefined,
    page: 0,
    searchPhrase: '',
    contentSortMode: 'date-desc',
    selectedItem: undefined,
    selectedItemTmdbPending: false,
};

export function withStalkerSelection() {
    return signalStoreFeature(
        withState<StalkerSelectionState>(initialSelectionState),
        withMethods((store) => {
            const tmdbEnrichment = inject(TmdbEnrichmentService);
            // Bumped on every selection: only the latest selection's TMDB
            // match may clear `selectedItemTmdbPending`, also when the same
            // item is reopened or an item carries no id.
            let selectionToken = 0;

            return {
                setSelectedContentType(
                    type: 'vod' | 'itv' | 'series' | 'radio'
                ) {
                    if (store.selectedContentType() === type) {
                        return;
                    }

                    // Without the page reset, switching e.g. /vod -> /series with
                    // the same category id ('*' on both section roots) would leave
                    // page > 1 in place and make the new type's FIRST response an
                    // append onto the old type's accumulated list.
                    patchState(store, { selectedContentType: type, page: 0 });
                },
                setSelectedCategory(id: string | number | null) {
                    const newId =
                        id !== null && id !== undefined ? String(id) : null;
                    if (store.selectedCategoryId() === newId) {
                        return;
                    }
                    patchState(store, {
                        selectedCategoryId: newId,
                        page: 0,
                    });
                },
                setSelectedSerialId(id: string) {
                    patchState(store, { selectedSerialId: id });
                },
                setSelectedVodId(id: string) {
                    patchState(store, { selectedVodId: id });
                },
                setSelectedItvId(id: string) {
                    patchState(store, { selectedItvId: id });
                },
                setPage(page: number) {
                    if (store.page() === page) {
                        return;
                    }

                    patchState(store, { page });
                },
                /** Advances to the next portal page (infinite-scroll append). */
                nextPage() {
                    patchState(store, { page: store.page() + 1 });
                },
                setSearchPhrase(phrase: string) {
                    if (store.searchPhrase() === phrase) {
                        return;
                    }

                    // ITV search is local to each surface; keep the shared catalog pages.
                    patchState(store, {
                        searchPhrase: phrase,
                        ...(store.selectedContentType() === 'itv'
                            ? {}
                            : { page: 0 }),
                    });
                },
                setContentSortMode(mode: StalkerCatalogSortMode) {
                    if (store.contentSortMode() === mode) {
                        return;
                    }

                    // A new order is a new list: the first page replaces the
                    // accumulated pages instead of appending to them.
                    patchState(store, { contentSortMode: mode, page: 0 });
                },
                setSelectedItem(
                    selectedItem: StalkerVodSource | null | undefined
                ) {
                    const selectedIdRaw =
                        selectedItem?.id !== undefined &&
                        selectedItem?.id !== null
                            ? selectedItem.id
                            : undefined;
                    const selectedId =
                        selectedIdRaw !== undefined
                            ? normalizeStalkerEntityId(selectedIdRaw)
                            : undefined;
                    // serialSeasonsResource fetches regular-series seasons
                    // (get_ordered_list&type=series) on every selectedSerialId
                    // change, and it is the only episode source for a `series`
                    // selection. Every other content type resolves episodes
                    // elsewhere — embedded series[] and Ministra is_series items
                    // are always opened as `vod` — so carrying the id there only
                    // fires a portal request whose result is discarded.
                    const contentType = store.selectedContentType();
                    patchState(store, {
                        selectedVodId: selectedId,
                        selectedSerialId:
                            contentType === 'series' ? selectedId : undefined,
                        selectedItvId: selectedId,
                        selectedItem,
                        selectedItemTmdbPending: false,
                    });

                    // Async, best-effort TMDB enrichment for VOD/series detail
                    // selections. Applies via patchState (not setSelectedItem)
                    // so the hook cannot recurse; live/radio items are skipped.
                    if (
                        selectedItem &&
                        (contentType === 'vod' || contentType === 'series')
                    ) {
                        const token = ++selectionToken;
                        patchState(store, {
                            selectedItemTmdbPending: tmdbEnrichment.isEnabled(),
                        });
                        void enrichStalkerSelectionWithTmdb(
                            store,
                            tmdbEnrichment,
                            selectedItem,
                            stalkerSelectionMediaType(
                                selectedItem,
                                contentType
                            ),
                            (enriched) =>
                                patchState(store, { selectedItem: enriched })
                        ).finally(() => {
                            if (token === selectionToken) {
                                patchState(store, {
                                    selectedItemTmdbPending: false,
                                });
                            }
                        });
                    }
                },
                clearSelectedItem() {
                    patchState(store, {
                        selectedVodId: undefined,
                        selectedSerialId: undefined,
                        selectedItvId: undefined,
                        selectedItem: undefined,
                        selectedItemTmdbPending: false,
                    });
                },
            };
        })
    );
}
