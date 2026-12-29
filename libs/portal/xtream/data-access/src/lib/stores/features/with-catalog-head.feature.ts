import { computed, inject, Injector } from '@angular/core';
import {
    categoryHeadOwnerStamp,
    categorySelectionClientFor,
} from '@iptvnator/services/category-selection';
import { toStreamType } from './with-content.state';
import { signalStoreFeature, type, withComputed } from '@ngrx/signals';
import type { ContentState } from './with-content.state';
import {
    matchesCurrentSelection,
    type SelectionState,
    type XtreamSelectionItem,
} from './with-selection.models';

/** A verified linked selection must still own the head; an unknown capability
 * may not be interpreted as permission to display an unscoped preview. */
function categoryHeadCurrent(
    head: NonNullable<ContentState['catalogHead']>,
    injector: Injector
): boolean {
    if (
        head.categorySelectionOwnerStamp !== undefined &&
        categoryHeadOwnerStamp(injector) !== head.categorySelectionOwnerStamp
    )
        return false;
    const client = categorySelectionClientFor(injector);
    client?.observe();
    if (client?.supports(head.playlistId)) {
        const stamp = client.catalogHeadStamp({
            sourceId: head.playlistId,
            provider: 'xtream',
            section: toStreamType(head.type) as 'movie' | 'series',
        });
        return !!stamp && stamp === head.categorySelectionStamp;
    }
    return (
        !client?.mayRequireSelection(head.playlistId) &&
        head.categorySelectionStamp === undefined
    );
}

/**
 * What the catalog view shows while the selected movie or series list is
 * still being read: the first page the store read ahead of it.
 *
 * The page was read in one order and without filters, so it stands in for
 * the list only while the view asks for exactly that: every category, no
 * search, no rating, genre or watch filter, newest first. A saved scroll position
 * needs the rows the user had scrolled to, which the page does not have.
 * In every other case the view waits for the list, as it did before.
 */
export function withCatalogHead() {
    return signalStoreFeature(
        {
            state: type<
                Pick<ContentState, 'catalogHead' | 'contentLoadStateByType'> &
                    Pick<
                        SelectionState,
                        | 'categorySearchTerm'
                        | 'contentSortMode'
                        | 'genreFilter'
                        | 'minRating'
                        | 'savedCatalogScrolls'
                        | 'selectedCategoryId'
                        | 'selectedContentType'
                        | 'watchStateFilter'
                    > & { currentPlaylist: { id: string } | null }
            >(),
        },
        withComputed((store, injector = inject(Injector)) => ({
            catalogHeadItems: computed(
                (): readonly XtreamSelectionItem[] | null => {
                    const head = store.catalogHead();
                    const contentType = store.selectedContentType();
                    if (
                        !head ||
                        head.type !== contentType ||
                        head.playlistId !== store.currentPlaylist()?.id ||
                        store.contentLoadStateByType()[contentType] !==
                            'loading'
                    ) {
                        return null;
                    }

                    if (!categoryHeadCurrent(head, injector)) return null;

                    const selection = {
                        contentType,
                        categoryId: store.selectedCategoryId(),
                        searchTerm: store.categorySearchTerm(),
                        sortMode: store.contentSortMode(),
                        minRating: store.minRating(),
                        genre: store.genreFilter(),
                        watchStateFilter: store.watchStateFilter(),
                    };
                    const showsWholeList =
                        selection.categoryId === null &&
                        selection.searchTerm.trim() === '' &&
                        selection.sortMode === 'date-desc' &&
                        !((selection.minRating ?? 0) > 0) &&
                        selection.genre === null &&
                        selection.watchStateFilter === null;
                    if (
                        !showsWholeList ||
                        store
                            .savedCatalogScrolls()
                            .some((saved) =>
                                matchesCurrentSelection(saved, selection)
                            )
                    ) {
                        return null;
                    }
                    // Rows of the saved list, typed as the selection selectors
                    // type the list itself.
                    return head.items as readonly unknown[] as readonly XtreamSelectionItem[];
                }
            ),
        }))
    );
}
