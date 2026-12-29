import {
    type CategorySelectionChange,
    type CategorySelectionPatch,
    type CategorySelectionSnapshot,
    compileCategorySelection,
} from '@iptvnator/shared/interfaces/category-selection';

export interface CategorySelectionDraftRow {
    readonly categoryId: string;
    readonly enabled: boolean;
}

/** Never treat a user's presentation preference as an authorization/parental lock. */
export function categorySelectionInitialized(
    snapshot: CategorySelectionSnapshot
): boolean {
    return (
        snapshot.baseline.revision > 0 ||
        (snapshot.overrides?.revision ?? 0) > 0
    );
}

/** Named profiles always inherit the server baseline, even before its first save. */
export function categorySelectionUsesServer(
    snapshot: CategorySelectionSnapshot
): boolean {
    return (
        snapshot.address.scope !== 'shared' ||
        categorySelectionInitialized(snapshot)
    );
}

/** A first explicit Save imports the reviewed local draft; reads never upload. */
export function categorySelectionChanges(
    snapshot: CategorySelectionSnapshot,
    rows: readonly CategorySelectionDraftRow[]
): CategorySelectionPatch {
    const enabled = compileCategorySelection(snapshot);
    const { scope, sourceIncarnation } = snapshot.address;
    const initial = !categorySelectionInitialized(snapshot);
    const changes: CategorySelectionChange[] = rows
        .filter((row) => enabled(row.categoryId) !== row.enabled)
        .map(({ categoryId, enabled }) => ({ categoryId, enabled }));
    if (initial && scope !== 'shared' && !changes.length) {
        // PATCH requires a change. Clearing an absent override creates revision
        // one without pinning the inherited choice to its current value.
        if (!rows.length) throw new Error('No categories to initialize');
        changes.push({ categoryId: rows[0].categoryId, enabled: null });
    }
    return {
        sourceIncarnation,
        changes,
        ...(initial && scope === 'shared'
            ? { defaultEnabled: snapshot.baseline.defaultEnabled }
            : {}),
    };
}
