import { computed, type Signal } from '@angular/core';
import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';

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
