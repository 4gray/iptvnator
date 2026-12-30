import {
    compileCategorySelection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';

/** The shared index is never rebuilt or truncated for a viewer. Only the
 * query's count, rows and visible facets use the authenticated preference.
 * One JSON parameter avoids SQLite's placeholder count limit for large sets. */
export function catalogueSelectionFilter(snapshot: CategorySelectionSnapshot) {
    const enabled = compileCategorySelection(snapshot);
    const defaultEnabled = snapshot.baseline.defaultEnabled;
    const exact = new Set([
        ...snapshot.baseline.choices.map((choice) => choice.categoryId),
        ...(snapshot.overrides?.choices ?? []).map(
            (choice) => choice.categoryId
        ),
    ]);
    const exceptions = [...exact].filter(
        (id) => enabled(id) !== defaultEnabled
    );
    if (!exceptions.length)
        return { enabled, where: defaultEnabled ? '' : '0', args: [] };
    return {
        enabled,
        where: `category ${defaultEnabled ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(?))`,
        args: [JSON.stringify(exceptions)],
    };
}
