import {
    type SourceActivityService,
    type XCategoryFromDb,
} from '@iptvnator/services';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    categorySelectionChanges,
    type CategorySelectionService,
} from '@iptvnator/services/category-selection';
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
export type ExistingCategoryReview = {
    verified: number;
    enabled: number;
    unavailable: number;
    unverifiedCurrent: number;
    linkedSections: number;
};
export type ExistingCategoryProjection = {
    rows: XCategoryFromDb[];
    review: ExistingCategoryReview;
};
export type ExistingCategoryImportPlan = {
    plans: Plan[];
    skipped: number;
    review: ExistingCategoryReview | null;
};

/** Import only witnessed old source defaults, never local locks or activity. */
export async function planExistingCategoryDefaults(
    client: Pick<CategorySelectionService, 'read'>,
    sourceIds: readonly string[],
    rowsFor: (
        id: string,
        section: DbSection,
        snapshot: CategorySelectionSnapshot
    ) => Promise<XCategoryFromDb[] | ExistingCategoryProjection>,
    assertCurrent: () => void
): Promise<ExistingCategoryImportPlan> {
    const plans: Plan[] = [];
    let skipped = 0;
    const review: ExistingCategoryReview = {
        verified: 0,
        enabled: 0,
        unavailable: 0,
        unverifiedCurrent: 0,
        linkedSections: 0,
    };
    let reviewed = false;
    for (const sourceId of new Set(sourceIds)) {
        for (const [section, dbSection] of sections) {
            assertCurrent();
            const snapshot = await client.read(
                { sourceId, provider: 'xtream', section },
                true
            );
            if (!snapshot || snapshot.address.scope !== 'shared')
                throw new Error('Category selection owner changed');
            if (snapshot.baseline.revision !== 0) {
                skipped++;
                continue;
            }
            const projection = await rowsFor(sourceId, dbSection, snapshot);
            const rows = Array.isArray(projection)
                ? projection
                : projection.rows;
            if (!Array.isArray(projection)) {
                const delta = projection.review;
                review.verified += delta.verified;
                review.enabled += delta.enabled;
                review.unavailable += delta.unavailable;
                review.unverifiedCurrent += delta.unverifiedCurrent;
                reviewed = true;
            }
            assertCurrent();
            if (!rows.length) {
                skipped++;
                continue;
            }
            if (Array.isArray(projection)) review.linkedSections++;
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
                Array.isArray(projection)
                    ? categorySelectionChanges(
                          snapshot,
                          rows.map((row) => ({
                              categoryId: row.rawCategoryId!,
                              enabled: !row.hidden,
                          }))
                      )
                    : {
                          sourceIncarnation: snapshot.address.sourceIncarnation,
                          defaultEnabled: false,
                          changes: rows
                              .filter((row) => !row.hidden)
                              .map((row) => ({
                                  categoryId: row.rawCategoryId!,
                                  enabled: true,
                              })),
                      },
                snapshot.address
            );
            plans.push({ snapshot, patch });
        }
    }
    return { plans, skipped, review: reviewed ? review : null };
}

/** Read under the existing source-activity lease and editor ownership fence. */
export function readExistingCategoryDefaults(
    id: string,
    type: DbSection,
    snapshot: CategorySelectionSnapshot,
    sourceActivity: Pick<SourceActivityService, 'runWhenIdle'>,
    dataSource: Pick<IXtreamDataSource, 'getAllCategories'>,
    requireCurrent: () => void
): Promise<XCategoryFromDb[] | ExistingCategoryProjection> {
    return sourceActivity.runWhenIdle(id, async () => {
        requireCurrent();
        const legacy =
            await window.electron?.dbReadStandaloneCategorySelection?.(
                id,
                type,
                snapshot.address.instanceId
            );
        requireCurrent();
        if (!legacy?.length) return dataSource.getAllCategories(id, type);
        const inventory = await dataSource.getAllCategories(id, type, true);
        requireCurrent();
        return previewStandaloneCategorySelection(legacy, inventory);
    });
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

/** An explicit review can carry witnessed preferences despite provider drift.
 * Never map a missing, renamed or ambiguous old identity by guesswork.
 * New/unwitnessed current and future categories require an explicit later opt-in. */
export function previewStandaloneCategorySelection(
    legacy: readonly ExistingCategorySelectionRow[],
    inventory: readonly XCategoryFromDb[]
): ExistingCategoryProjection {
    const byNumber = new Map<number, XCategoryFromDb>();
    const raw = new Set<string>();
    for (const row of inventory) {
        if (
            !Number.isSafeInteger(row.xtream_id) ||
            typeof row.rawCategoryId !== 'string' ||
            !row.rawCategoryId ||
            typeof row.name !== 'string' ||
            byNumber.has(row.xtream_id) ||
            raw.has(row.rawCategoryId)
        )
            throw new Error(
                'Provider category identity unavailable or ambiguous'
            );
        byNumber.set(row.xtream_id, row);
        raw.add(row.rawCategoryId);
    }
    const choices = new Map<string, boolean>();
    const seen = new Set<number>();
    let unavailable = 0;
    for (const old of legacy) {
        if (!Number.isSafeInteger(old.xtreamId) || seen.has(old.xtreamId))
            throw new Error('Standalone category identity ambiguous');
        seen.add(old.xtreamId);
        const match = byNumber.get(old.xtreamId);
        if (
            !match ||
            (old.rawCategoryId !== null
                ? match.rawCategoryId !== old.rawCategoryId
                : match.name !== old.name)
        ) {
            unavailable++;
            continue;
        }
        choices.set(match.rawCategoryId!, old.hidden);
    }
    if (!choices.size) throw new Error('No verified standalone categories');
    return {
        rows: inventory.map((row) => ({
            ...row,
            hidden: choices.get(row.rawCategoryId!) ?? true,
        })),
        review: {
            verified: choices.size,
            enabled: [...choices.values()].filter((hidden) => !hidden).length,
            unavailable,
            unverifiedCurrent: inventory.length - choices.size,
            linkedSections: 0,
        },
    };
}
