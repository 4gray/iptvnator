import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    countContentRowsByCategory,
    deleteCategoriesWhere,
    deleteContentByCategoryGroups,
} from './catalog-deletion';
import { applyExplicitCategoryVisibility } from './category-visibility';
import { chunkValues, type OperationControl } from './operation-control';

type CategoryType = 'live' | 'movies' | 'series';
type CategoryValue = typeof schema.categories.$inferInsert;

/**
 * A category save is not a tracked operation, so no controller pauses its
 * commits. Dropped categories can hold many rows: between their commits the
 * worker gets to serve the requests that queued up, as it does in a delete.
 */
const BETWEEN_COMMITS: OperationControl = {
    checkpoint: () => new Promise<void>((resolve) => setImmediate(resolve)),
};

/**
 * Brings the saved categories of one type in line with the provider's new
 * answer. A category is found by its provider ID: a saved one keeps its row
 * ID and the content under it and takes the new name, order and flags, a new
 * one is added. A category the provider dropped goes with its content, in
 * the usual row-budgeted commits.
 */
export async function mergeXtreamCategories(
    db: AppDatabase,
    playlistId: string,
    type: CategoryType,
    values: CategoryValue[]
): Promise<void> {
    const scope = and(
        eq(schema.categories.playlistId, playlistId),
        eq(schema.categories.type, type)
    );
    const listed = [...new Set(values.map(({ xtreamId }) => xtreamId))];
    const dropped = and(
        scope,
        listed.length > 0
            ? notInArray(schema.categories.xtreamId, listed)
            : undefined
    );
    const droppedIds = (
        await db
            .select({ id: schema.categories.id })
            .from(schema.categories)
            .where(dropped)
    ).map(({ id }) => id);
    if (droppedIds.length > 0) {
        const byId = inArray(schema.categories.id, droppedIds);
        await deleteContentByCategoryGroups(
            db,
            await countContentRowsByCategory(db, byId),
            { phase: 'deleting-content', control: BETWEEN_COMMITS }
        );
        await deleteCategoriesWhere(db, byId);
    }

    db.transaction((tx) => {
        // Of two answers with the same provider ID the first wins, as the
        // import's ON CONFLICT DO NOTHING has it. No row ID is inserted: the
        // provider ID is the only conflict the upsert resolves.
        const first = new Map<number, CategoryValue>();
        for (const { id: _id, ...value } of values) {
            if (!first.has(value.xtreamId)) first.set(value.xtreamId, value);
        }
        // A category-only response cannot attest to retained content. Clear
        // proof for affected numeric groups before any raw ID or name
        // change. Verified later content can attest to the new exact raw ID.
        const changed = tx
            .select({
                id: schema.categories.id,
                xtreamId: schema.categories.xtreamId,
                name: schema.categories.name,
                rawCategoryId: schema.categories.rawCategoryId,
            })
            .from(schema.categories)
            .where(scope)
            .all()
            .filter(
                (row) =>
                    first.has(row.xtreamId) &&
                    (row.rawCategoryId !==
                        (first.get(row.xtreamId)?.rawCategoryId ?? null) ||
                        row.name !== first.get(row.xtreamId)?.name)
            )
            .map((row) => row.id);
        for (const ids of chunkValues(changed, 1000)) {
            tx.update(schema.content)
                .set({ rawCategoryId: null })
                .where(inArray(schema.content.categoryId, ids))
                .run();
        }
        const applied = applyExplicitCategoryVisibility(tx, playlistId, [
            ...first.values(),
        ]);
        for (const chunk of chunkValues(applied, 1000)) {
            tx.insert(schema.categories)
                .values(chunk)
                .onConflictDoUpdate({
                    target: [
                        schema.categories.playlistId,
                        schema.categories.type,
                        schema.categories.xtreamId,
                    ],
                    set: {
                        name: sql`excluded.name`,
                        hidden: sql`excluded.hidden`,
                        locked: sql`excluded.locked`,
                        providerOrder: sql`excluded.provider_order`,
                        rawCategoryId: sql`excluded.raw_category_id`,
                    },
                })
                .run();
        }
    });
}
