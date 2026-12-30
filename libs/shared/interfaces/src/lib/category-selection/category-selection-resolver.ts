import type {
    CategorySelectionChoice,
    CategorySelectionChange,
    CategorySelectionSnapshot,
} from './category-selection.contract';
import { categorySelectionAddressKey } from './category-selection.parse';

/** Compile once per accepted revision; catalogue scans do constant-time exact lookups. */
export function compileCategorySelection(
    snapshot: CategorySelectionSnapshot
): (categoryId?: string) => boolean {
    const choices = new Map(
        snapshot.baseline.choices.map(({ categoryId, enabled }) => [
            categoryId,
            enabled,
        ])
    );
    for (const choice of snapshot.overrides?.choices ?? [])
        choices.set(choice.categoryId, choice.enabled);
    const defaultEnabled = snapshot.baseline.defaultEnabled;
    return (categoryId) =>
        categoryId === undefined ||
        (categoryId === '' && snapshot.address.provider !== 'm3u')
            ? defaultEnabled
            : (choices.get(categoryId) ?? defaultEnabled);
}

/** Explicit profile choice wins, then exact household choice, then household default. */
export function isCategoryEnabled(
    snapshot: CategorySelectionSnapshot,
    categoryId?: string
): boolean {
    return compileCategorySelection(snapshot)(categoryId);
}

/** Keep the provider's order and only filter the categories it actually supplied. */
export function effectiveCategoryIds(
    snapshot: CategorySelectionSnapshot,
    available: readonly string[]
): string[] {
    return available.filter(compileCategorySelection(snapshot));
}

/** Apply sparse changes; retain unavailable categories and equal-valued explicit overrides. */
export function applyCategorySelectionChanges(
    choices: readonly CategorySelectionChoice[],
    changes: readonly CategorySelectionChange[]
): CategorySelectionChoice[] {
    const values = new Map(
        choices.map(({ categoryId, enabled }) => [categoryId, enabled])
    );
    for (const { categoryId, enabled } of changes) {
        if (enabled === null) values.delete(categoryId);
        else values.set(categoryId, enabled);
    }
    return Array.from(values, ([categoryId, enabled]) => ({
        categoryId,
        enabled,
    }));
}

/** Cache and pending-search key: never reuse another incarnation/profile/revision. */
export function categorySelectionFenceKey(
    snapshot: CategorySelectionSnapshot
): string {
    return JSON.stringify([
        categorySelectionAddressKey(snapshot.address),
        snapshot.etag,
        snapshot.baseline.revision,
        snapshot.overrides?.revision ?? null,
    ]);
}

/** HTML collapses runs of spaces. Keep the opaque key separate from its label. */
export function displayM3uGroupName(id: string, ungrouped: string): string {
    if (!id) return ungrouped;
    return id.replace(/ +/g, (spaces: string, index: number) =>
        index === 0 || index + spaces.length === id.length || spaces.length > 1
            ? '␠'.repeat(spaces.length)
            : spaces
    );
}
