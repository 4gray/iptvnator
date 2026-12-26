import {
    compileCategorySelection,
    type CategorySelectionPatch,
    type CategorySelectionSnapshot,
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
    return {
        sourceIncarnation: snapshot.address.sourceIncarnation,
        changes: rows
            .filter((row) => enabled(row.categoryId) !== row.enabled)
            .map((row) => ({
                categoryId: row.categoryId,
                enabled: row.enabled,
            })),
        ...(!categorySelectionInitialized(snapshot) &&
        snapshot.address.scope === 'shared'
            ? { defaultEnabled: snapshot.baseline.defaultEnabled }
            : {}),
    };
}
