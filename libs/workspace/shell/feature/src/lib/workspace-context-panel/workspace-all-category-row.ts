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

/** Adds the total of the listed categories under the "All" row's key. */
export function withAllCategoryCount(
    categories: readonly WorkspaceCategoryViewItem[],
    counts: Map<number, number>
): Map<number, number> {
    let total = 0;
    for (const category of categories) {
        total += counts.get(Number(category.id ?? category.category_id)) ?? 0;
    }
    // The view looks the row up by Number('*'); NaN is a valid Map key.
    return new Map(counts).set(Number(ALL_CATEGORY_ID), total);
}
