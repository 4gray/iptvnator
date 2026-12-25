import {
    categorySelectionChanges,
    type CategorySelectionService,
    type XCategoryFromDb,
} from '@iptvnator/services';
import type { ExistingCategorySelectionRow } from '@iptvnator/shared/interfaces';
import {
    parseCategorySelectionPatch,
    type CategorySelectionPatch,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';

const sections = [
    ['live', 'live'],
    ['movie', 'movies'],
    ['series', 'series'],
] as const;
type DbSection = (typeof sections)[number][1];
type Plan = {
    snapshot: CategorySelectionSnapshot;
    patch: CategorySelectionPatch;
};

/** Import only witnessed old source defaults, never local locks or activity. */
export async function planExistingCategoryDefaults(
    client: Pick<CategorySelectionService, 'read'>,
    sourceIds: readonly string[],
    rowsFor: (
        id: string,
        section: DbSection,
        snapshot: CategorySelectionSnapshot
    ) => Promise<XCategoryFromDb[]>,
    assertCurrent: () => void
): Promise<{ plans: Plan[]; skipped: number }> {
    const plans: Plan[] = [];
    let skipped = 0;
    for (const sourceId of new Set(sourceIds)) {
        for (const [section, dbSection] of sections) {
            assertCurrent();
            const snapshot = await client.read(
                { sourceId, provider: 'xtream', section },
                true
            );
            if (!snapshot || snapshot.address.scope !== 'shared')
                throw new Error('Category selection owner changed');
            if (snapshot.baseline.revision !== 0) continue;
            const rows = await rowsFor(sourceId, dbSection, snapshot);
            assertCurrent();
            if (!rows.length) {
                skipped++;
                continue;
            }
            const ids = new Set(rows.map((row) => row.rawCategoryId));
            const numericIds = new Set(rows.map((row) => row.xtream_id));
            if (
                rows.some(
                    (row) =>
                        typeof row.rawCategoryId !== 'string' ||
                        !row.rawCategoryId
                ) ||
                ids.size !== rows.length ||
                numericIds.size !== rows.length
            )
                throw new Error(
                    'Existing category identity is unavailable or ambiguous'
                );
            const patch = parseCategorySelectionPatch(
                categorySelectionChanges(
                    snapshot,
                    rows.map((row) => ({
                        categoryId: row.rawCategoryId!,
                        enabled: !row.hidden,
                    }))
                ),
                snapshot.address
            );
            plans.push({ snapshot, patch });
        }
    }
    return { plans, skipped };
}

/** Match old lossy numeric IDs only with one fresh same-account provider row
 * and the exact old category name. A previously witnessed raw ID remains exact. */
export function projectStandaloneCategorySelection(
    legacy: readonly ExistingCategorySelectionRow[],
    inventory: readonly XCategoryFromDb[]
): XCategoryFromDb[] {
    const byNumber = new Map<number, XCategoryFromDb[]>();
    for (const row of inventory) {
        if (
            !Number.isSafeInteger(row.xtream_id) ||
            typeof row.rawCategoryId !== 'string' ||
            !row.rawCategoryId ||
            typeof row.name !== 'string'
        )
            throw new Error('Provider category identity is unavailable');
        const found = byNumber.get(row.xtream_id) ?? [];
        found.push(row);
        byNumber.set(row.xtream_id, found);
    }
    const choices = new Map<string, boolean>();
    for (const old of legacy) {
        const matches = byNumber.get(old.xtreamId) ?? [];
        if (
            matches.length !== 1 ||
            (old.rawCategoryId !== null
                ? matches[0].rawCategoryId !== old.rawCategoryId
                : matches[0].name !== old.name) ||
            choices.has(matches[0].rawCategoryId!)
        )
            throw new Error('Standalone category identity cannot be verified');
        choices.set(matches[0].rawCategoryId!, old.hidden);
    }
    // New categories inherit the server's enabled default, not guessed old preferences.
    return inventory.map((row) => ({
        ...row,
        hidden: choices.get(row.rawCategoryId!) ?? false,
    }));
}
