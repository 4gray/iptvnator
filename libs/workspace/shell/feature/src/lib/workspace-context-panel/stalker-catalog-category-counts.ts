import { computed, type Signal } from '@angular/core';
import {
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import type { WorkspaceCategoryViewItem } from './components/workspace-context-category-view.component';

interface CountedCategory {
    readonly id?: string | number;
    readonly category_id?: string | number;
}

const providerIdOf = (category: CountedCategory): string =>
    String(category.category_id ?? category.id);

/**
 * Movie or series counts per category from the source's finished local
 * copy, keyed like the rail reads them (`Number(id)`, the "All" row under
 * `NaN`). Only the rows on screen count, so the "All" total cannot reveal
 * hidden or locked categories. The "All" row gets a count only when every
 * stored title sits in a category the portal lists (`allCategories`, the
 * locked ones included); titles without one or in an unknown category
 * would be missing from it. `null` when there is no finished copy.
 */
export function stalkerCatalogCategoryCounts(
    types: readonly StalkerCatalogTypeState[] | null | undefined,
    section: string,
    categories: readonly CountedCategory[],
    allCategories: readonly CountedCategory[] = categories
): Map<number, number> | null {
    const counts = types?.find(
        (state) => state.type === section
    )?.categoryCounts;
    if (!counts) {
        return null;
    }
    const result = new Map<number, number>();
    let total = 0;
    for (const category of categories) {
        const providerId = providerIdOf(category);
        const key = Number(category.id ?? category.category_id);
        const count = counts[providerId];
        // Non-numeric ids would collide with the "All" row's NaN key.
        if (providerId === '*' || count === undefined || Number.isNaN(key)) {
            continue;
        }
        result.set(key, count);
        total += count;
    }
    const listed = new Set(allCategories.map(providerIdOf));
    if (Object.keys(counts).every((id) => listed.has(id))) {
        result.set(Number.NaN, total);
    }
    return result;
}

/**
 * How many new titles the section's "New" row lists: those of the copy's
 * new titles that are not in a hidden or locked category (listed in
 * `allCategories` but not in `categories`). 0 without a finished copy.
 */
export function stalkerNewTitlesCount(
    types: readonly StalkerCatalogTypeState[] | null | undefined,
    section: string,
    categories: readonly CountedCategory[],
    allCategories: readonly CountedCategory[]
): number {
    const counts = types?.find((state) => state.type === section)?.newCounts;
    // Every category withheld leaves nothing the row could list.
    if (!counts || categories.length === 0) return 0;
    const visible = new Set(categories.map(providerIdOf));
    const withheld = new Set(
        allCategories.map(providerIdOf).filter((id) => !visible.has(id))
    );
    return Object.entries(counts).reduce(
        (total, [id, count]) => (withheld.has(id) ? total : total + count),
        0
    );
}

/**
 * The rail with its "New" row on top, while the section has new titles and
 * no category search narrows the rail.
 */
export function withNewTitlesRow<T extends WorkspaceCategoryViewItem>(
    categories: readonly T[],
    count: number,
    searchTerm: string
): ReadonlyArray<T | WorkspaceCategoryViewItem> {
    return count > 0 && !searchTerm.trim()
        ? [
              {
                  id: STALKER_CATALOG_NEW_CATEGORY_ID,
                  category_id: STALKER_CATALOG_NEW_CATEGORY_ID,
                  labelKey: 'WORKSPACE.CONTEXT.NEW_TITLES',
                  appRow: true,
                  ownCount: count,
                  accent: 'new',
              },
              ...categories,
          ]
        : categories;
}

interface BadgeDeps {
    readonly store: {
        readonly itvCategoryItemCounts: Signal<Map<number, number>>;
        readonly itvFullListActive: Signal<boolean>;
        readonly itvFullListLoading: Signal<boolean>;
    };
    readonly catalogTypes?: Signal<readonly StalkerCatalogTypeState[] | null>;
    readonly isStalker: Signal<boolean>;
    readonly section: Signal<string>;
    readonly categories: Signal<readonly CountedCategory[]>;
    /** The section's categories, hidden and locked ones included. */
    readonly allCategories: Signal<readonly CountedCategory[]>;
}

/**
 * Count badges of a Stalker category rail: Live TV from the cached full
 * channel list, movies and series from a finished local copy (Labs).
 * Elsewhere the totals are unknown, because those sections page lazily.
 */
export function stalkerCategoryBadges(deps: BadgeDeps) {
    const { store } = deps;
    const catalog = computed(() =>
        stalkerCatalogCategoryCounts(
            deps.isStalker() ? deps.catalogTypes?.() : null,
            deps.section(),
            deps.categories(),
            deps.allCategories()
        )
    );
    const liveTv = computed(() => deps.isStalker() && deps.section() === 'itv');
    return {
        newTitles: computed(() =>
            deps.isStalker()
                ? stalkerNewTitlesCount(
                      deps.catalogTypes?.(),
                      deps.section(),
                      deps.categories(),
                      deps.allCategories()
                  )
                : 0
        ),
        itemCounts: computed(() => catalog() ?? store.itvCategoryItemCounts()),
        showCounts: computed(
            () =>
                catalog() !== null ||
                (liveTv() &&
                    (store.itvFullListActive() || store.itvFullListLoading()))
        ),
        displayMode: computed<'loading' | 'ready'>(() =>
            catalog() !== null || store.itvFullListActive()
                ? 'ready'
                : 'loading'
        ),
    };
}
