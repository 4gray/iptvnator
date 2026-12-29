import type { CategoryImportReview } from '@iptvnator/ui/components';
import { firstValueFrom } from 'rxjs';
import {
    type PlaylistsService,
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
export type ExistingCategoryProjection = {
    rows: XCategoryFromDb[];
    review: Omit<
        CategoryImportReview,
        'sources' | 'sections' | 'linkedSections'
    >;
};
export type ExistingCategoryImportPlan = {
    plans: Plan[];
    skipped: number;
    review: CategoryImportReview | null;
};

/** Import only witnessed old source defaults, never local locks or activity. */
export async function planExistingCategoryDefaults(
    client: Pick<CategorySelectionService, 'read' | 'supports'>,
    editor: CategorySelectionSnapshot,
    playlists: Pick<PlaylistsService, 'getAllPlaylists'>,
    sourceActivity: Pick<SourceActivityService, 'runWhenIdle'>,
    dataSource: Pick<IXtreamDataSource, 'getAllCategories'>,
    assertCurrent: () => void
): Promise<ExistingCategoryImportPlan> {
    const plans: Plan[] = [];
    let skipped = 0;
    const review: CategoryImportReview = {
        sources: 0,
        sections: 0,
        verified: 0,
        enabled: 0,
        unavailable: 0,
        unverifiedCurrent: 0,
        linkedSections: 0,
    };
    const sources = await firstValueFrom(playlists.getAllPlaylists());
    assertCurrent();
    const sourceIds = new Set(
        sources
            .filter(
                (p) => p.serverUrl && !p.macAddress && client.supports(p._id)
            )
            .map((p) => p._id)
    );
    if (!sourceIds.has(editor.address.sourceId))
        throw new Error('Category selection source is no longer linked');
    for (const sourceId of sourceIds) {
        let incarnation =
            sourceId === editor.address.sourceId
                ? editor.address.sourceIncarnation
                : undefined;
        for (const [section, dbSection] of sections) {
            assertCurrent();
            const snapshot = await client.read(
                { sourceId, provider: 'xtream', section },
                true
            );
            assertCurrent();
            if (
                !snapshot ||
                snapshot.address.scope !== 'shared' ||
                snapshot.address.instanceId !== editor.address.instanceId ||
                (incarnation !== undefined &&
                    incarnation !== snapshot.address.sourceIncarnation)
            )
                throw new Error('Category selection owner changed');
            incarnation = snapshot.address.sourceIncarnation;
            if (snapshot.baseline.revision !== 0) {
                skipped++;
                continue;
            }
            const projection = await readExistingCategoryDefaults(
                sourceId,
                dbSection,
                snapshot,
                sourceActivity,
                dataSource,
                assertCurrent
            );
            const rows = Array.isArray(projection)
                ? projection
                : projection.rows;
            if (!Array.isArray(projection)) {
                const delta = projection.review;
                review.verified += delta.verified;
                review.enabled += delta.enabled;
                review.unavailable += delta.unavailable;
                review.unverifiedCurrent += delta.unverifiedCurrent;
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
    review.sections = plans.length;
    review.sources = new Set(
        plans.map(({ snapshot }) => snapshot.address.sourceId)
    ).size;
    return { plans, skipped, review: plans.length ? review : null };
}

/** Read under the existing source-activity lease and editor ownership fence. */
function readExistingCategoryDefaults(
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
        },
    };
}
