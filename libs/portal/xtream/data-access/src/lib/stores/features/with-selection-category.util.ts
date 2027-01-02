import { computed, type Signal } from '@angular/core';
import type { ContentType } from '../../xtream-state';
import type {
    ParentSelectionStoreLike,
    XtreamSelectionCategory,
} from './with-selection.models';

/**
 * The category `categoryId` names, looked up in the selected type's list
 * first. PWA categories are raw provider rows whose ids are per type (a VOD
 * "5" and a live "5"); the other lists answer only when that one has no
 * match, as before. Electron rows carry unique SQLite ids either way.
 */
export function findSelectedCategory(
    store: ParentSelectionStoreLike,
    contentType: ContentType,
    categoryId: string | number
): XtreamSelectionCategory | undefined {
    const byType: Record<ContentType, XtreamSelectionCategory[]> = {
        vod: store.vodCategories?.() || [],
        live: store.liveCategories?.() || [],
        series: store.serialCategories?.() || [],
    };
    const matches = (category: XtreamSelectionCategory) =>
        category.id === categoryId ||
        category.category_id === String(categoryId);
    return (
        byType[contentType]?.find(matches) ??
        [...byType.vod, ...byType.live, ...byType.series].find(matches)
    );
}

/**
 * A map from category id to category name, over the VOD and series categories.
 * Used to give a movie card a genre from its category name when the provider
 * lists none (see the catalog genre bar). Ids follow `findSelectedCategory`:
 * electron ids are unique, PWA ids are per type, which is why only VOD and
 * series (never live) feed the movie and series genre bar.
 */
export function categoryNameMap(
    store: ParentSelectionStoreLike
): Signal<ReadonlyMap<number, string>> {
    return computed(() => {
        const byId = new Map<number, string>();
        const categories: XtreamSelectionCategory[] = [
            ...(store.vodCategories?.() || []),
            ...(store.serialCategories?.() || []),
        ];
        for (const category of categories) {
            const id = Number(category.category_id ?? category.id);
            const name = category.category_name ?? category.name;
            if (!Number.isNaN(id) && typeof name === 'string') {
                byId.set(id, name);
            }
        }
        return byId;
    });
}
