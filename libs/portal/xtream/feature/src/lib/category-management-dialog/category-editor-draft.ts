import type { Injector } from '@angular/core';
import {
    editPwaXtreamVisibility,
    type DatabaseService,
    type UserDataStorage,
    type XCategoryFromDb,
} from '@iptvnator/services';
import {
    categorySelectionClientFor,
    categorySelectionChanges,
} from '@iptvnator/services/category-selection';
import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { CategoryEditorRow } from '@iptvnator/ui/components';
export interface CategoryWithSelection extends CategoryEditorRow {
    readonly id: number;
    readonly providerId: number;
    readonly rawCategoryId?: string;
}

type VisibilityDeps = {
    injector: Injector;
    selection: () => CategorySelectionSnapshot | undefined;
    setSelection: (snapshot: CategorySelectionSnapshot) => void;
    sqlite: boolean;
    initialSelection: Map<number, boolean>;
    userDataStorage: UserDataStorage;
    playlistId: string;
    type: 'live' | 'movies' | 'series';
    db: Pick<DatabaseService, 'updateCategoryVisibility'>;
};

export async function saveCategoryVisibility(
    categories: CategoryWithSelection[],
    deps: VisibilityDeps
): Promise<void> {
    const snapshot = deps.selection();
    if (snapshot) {
        const client = categorySelectionClientFor(deps.injector);
        if (!client)
            throw new Error('Category selection connection unavailable');
        const patch = categorySelectionChanges(
            snapshot,
            categories.map((row) => ({
                categoryId: row.rawCategoryId ?? String(row.providerId),
                enabled: row.selected,
            }))
        );
        deps.setSelection(await client.save(snapshot, patch));
        return;
    }
    if (!deps.sqlite) {
        const changes = new Map(
            categories
                .filter(
                    (row) =>
                        row.selected !==
                        deps.initialSelection.get(row.providerId)
                )
                .map((row) => [row.providerId, row.selected])
        );
        editPwaXtreamVisibility(
            deps.userDataStorage,
            deps.playlistId,
            deps.type,
            changes
        );
        for (const [id, selected] of changes)
            deps.initialSelection.set(id, selected);
        return;
    }
    const changed = categories.filter(
        (row) => row.selected !== deps.initialSelection.get(row.providerId)
    );
    const toHide = changed.filter((c) => !c.selected);
    const toShow = changed.filter((c) => c.selected);
    if (toHide.length > 0) {
        if (
            !(await deps.db.updateCategoryVisibility(
                toHide.map((c) => c.id),
                true,
                true
            ))
        )
            throw new Error('Saving explicit category visibility failed.');
        for (const row of toHide) {
            deps.initialSelection.set(row.providerId, false);
        }
    }
    if (toShow.length > 0) {
        if (
            !(await deps.db.updateCategoryVisibility(
                toShow.map((c) => c.id),
                false,
                true
            ))
        )
            throw new Error('Saving explicit category visibility failed.');
        for (const row of toShow) {
            deps.initialSelection.set(row.providerId, true);
        }
    }
}

export function buildCategoryDraft(
    allCategories: XCategoryFromDb[],
    enabled: ReturnType<typeof compileCategorySelection> | undefined,
    lockedIds: Set<number>,
    itemCounts: Map<number, number>
) {
    const initialSelection = new Map(
        allCategories.map((category) => [
            category.xtream_id,
            enabled?.(category.rawCategoryId ?? String(category.xtream_id)) ??
                !category.hidden,
        ])
    );
    const categories = allCategories.map((c) => ({
        id: c.id,
        providerId: c.xtream_id,
        ...(typeof c.rawCategoryId === 'string'
            ? { rawCategoryId: c.rawCategoryId }
            : {}),
        name: c.name,
        count: itemCounts.get(c.id) ?? 0,
        selected:
            enabled?.(c.rawCategoryId ?? String(c.xtream_id)) ?? !c.hidden,
        lockedDraft: lockedIds.has(c.xtream_id),
    }));

    return { initialSelection, categories };
}
