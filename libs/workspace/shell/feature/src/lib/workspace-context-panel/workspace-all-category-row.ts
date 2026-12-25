import type { WorkspaceCategoryViewItem } from './components/workspace-context-category-view.component';

/** Id of the "All categories" row; Stalker portals send the same one. */
const ALL_CATEGORY_ID = '*';

const ALL_CATEGORY_ROW: WorkspaceCategoryViewItem = {
    id: ALL_CATEGORY_ID,
    category_id: ALL_CATEGORY_ID,
    labelKey: 'PORTALS.ALL_CATEGORIES',
    appRow: true,
};

export function isAllCategoryRow(item: WorkspaceCategoryViewItem): boolean {
    return String(item.category_id ?? item.id) === ALL_CATEGORY_ID;
}

/**
 * Xtream has no "All" category of its own: no selection means everything.
 * The rail shows that state as a first row, like a Stalker portal does.
 */
export function withAllCategoryRow<T extends WorkspaceCategoryViewItem>(
    categories: readonly T[]
): ReadonlyArray<T | WorkspaceCategoryViewItem> {
    return categories.length > 0 ? [ALL_CATEGORY_ROW, ...categories] : [];
}

/**
 * Adds the total under the "All" row's key: what the page with no category
 * selected lists. A source read from the local database lists the items of
 * its visible categories; one read from the provider's API lists every item,
 * also those whose category the provider did not send.
 */
export function withAllCategoryCount(
    categories: readonly (WorkspaceCategoryViewItem & { hidden?: boolean })[],
    counts: Map<number, number>,
    listsEveryItem: boolean
): Map<number, number> {
    let total = 0;
    if (listsEveryItem) {
        for (const count of counts.values()) total += count;
    } else {
        for (const category of categories) {
            if (category.hidden) continue;
            total +=
                counts.get(Number(category.id ?? category.category_id)) ?? 0;
        }
    }
    // The view looks the row up by Number('*'); NaN is a valid Map key.
    return new Map(counts).set(Number(ALL_CATEGORY_ID), total);
}
