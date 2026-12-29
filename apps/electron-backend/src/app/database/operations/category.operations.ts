import {
    selectedXtreamCategoryCondition,
    singleCategoryPolicy,
} from './search-category-selection';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { XTREAM_DATABASE_PERFORMANCE_PHASE } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { unlockedCategoryCondition } from '../parental-lock-state';
import {
    applyExplicitCategoryVisibility,
    updateExplicitCategoryVisibility,
} from './category-visibility';
import type { DatabaseOperationPerformancePhaseCapture } from './performance-phase-capture';
import { chunkValues } from './operation-control';
import { isXtreamCatalogMergeArmed } from './xtream-catalog-merge-state';
import { mergeXtreamCategories } from './xtream-category-merge';

import { rawCategoryEvidence } from './xtream-raw-category-evidence';

type XtreamCategoryInput = {
    category_name: string;
    category_id: string | number;
};

type XtreamCategoryValue = typeof schema.categories.$inferInsert;

// Category rows cross the DB-worker IPC boundary in the snake_case wire
// shape declared by XCategoryFromDb/XtreamCategoryFromDb. A bare select()
// would leak Drizzle's camelCase property names (xtreamId, playlistId)
// instead, silently breaking consumers such as the playlist backup
// export/restore (issue #1017).
const categoryWireShape = {
    id: schema.categories.id,
    playlist_id: schema.categories.playlistId,
    name: schema.categories.name,
    type: schema.categories.type,
    xtream_id: schema.categories.xtreamId,
    rawCategoryId: schema.categories.rawCategoryId,
    hidden: schema.categories.hidden,
    locked: schema.categories.locked,
};

function normalizeXtreamCategoryId(
    rawCategoryId: string | number
): number | null {
    const xtreamId = Number.parseInt(String(rawCategoryId), 10);

    return Number.isNaN(xtreamId) ? null : xtreamId;
}

/** Only an exact provider ID which maps uniquely to the local numeric category
 * row is recoverable. Distinct IDs collapsed by the old parser stay unknown. */
function exactRawCategoryIds(categories: XtreamCategoryInput[]) {
    const ids = new Map<number, { raw: string; name: string } | null>();
    for (const category of categories) {
        const numeric = normalizeXtreamCategoryId(category.category_id);
        const raw = rawCategoryEvidence(category.category_id);
        if (numeric === null) continue;
        if (
            raw === null ||
            Number(raw) !== numeric ||
            typeof category.category_name !== 'string'
        ) {
            ids.set(numeric, null);
            continue;
        }
        const next = { raw, name: category.category_name };
        const previous = ids.get(numeric);
        if (!ids.has(numeric)) ids.set(numeric, next);
        else if (
            !previous ||
            previous.raw !== raw ||
            previous.name !== next.name
        )
            ids.set(numeric, null);
    }
    return ids;
}

function recoverRawCategoryIds(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series',
    categories: XtreamCategoryInput[]
) {
    const ids = exactRawCategoryIds(categories);
    db.transaction((tx) => {
        const rows = tx
            .select({
                id: schema.categories.id,
                name: schema.categories.name,
                xtreamId: schema.categories.xtreamId,
                rawCategoryId: schema.categories.rawCategoryId,
            })
            .from(schema.categories)
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.categories.type, type)
                )
            )
            .all();
        for (const row of rows) {
            if (row.rawCategoryId === '') continue; // Ambiguous evidence needs a complete reimport.
            if (!ids.has(row.xtreamId)) continue; // An incomplete inventory proves nothing about absent rows.
            const witness = ids.get(row.xtreamId);
            const raw =
                witness &&
                witness.name === row.name &&
                (!row.rawCategoryId || row.rawCategoryId === witness.raw)
                    ? witness.raw
                    : '';
            if (raw === row.rawCategoryId) continue;
            tx.update(schema.categories)
                .set({ rawCategoryId: raw })
                .where(eq(schema.categories.id, row.id))
                .run();
            // A changed category-only witness must not re-authorize retained
            // media from a prior import or a previously collapsed alias.
            tx.update(schema.content)
                .set({ rawCategoryId: null })
                .where(eq(schema.content.categoryId, row.id))
                .run();
        }
    });
}
function normalizeXtreamCategories(
    playlistId: string,
    categories: XtreamCategoryInput[],
    type: 'live' | 'movies' | 'series',
    hiddenCategoryXtreamIds?: number[],
    lockedCategoryXtreamIds?: number[],
    retainedCategoryIds?: [number, number][]
): XtreamCategoryValue[] {
    const rawIds = exactRawCategoryIds(categories);
    const hiddenSet = new Set(hiddenCategoryXtreamIds || []);
    const lockedSet = new Set(lockedCategoryXtreamIds || []);
    const retained = retainedCategoryIds && new Map(retainedCategoryIds);

    return categories.flatMap((category, providerOrder) => {
        const xtreamId = normalizeXtreamCategoryId(category.category_id);

        if (xtreamId === null) {
            return [];
        }

        const id = retained?.get(xtreamId);
        // Reuse the row ID only once if the provider sends a duplicate category.
        retained?.delete(xtreamId);
        return [
            {
                id,
                providerOrder: retained ? providerOrder : undefined,
                playlistId,
                name: category.category_name,
                type,
                xtreamId,
                rawCategoryId: rawIds.get(xtreamId)?.raw ?? null,
                hidden: hiddenSet.has(xtreamId),
                locked: lockedSet.has(xtreamId),
            },
        ];
    });
}

async function insertXtreamCategories(
    db: AppDatabase,
    values: XtreamCategoryValue[]
): Promise<void> {
    db.transaction((tx) => {
        const applied = applyExplicitCategoryVisibility(
            tx,
            values[0].playlistId,
            values
        );
        // Bound statement parameters while keeping all category writes atomic.
        for (const chunk of chunkValues(applied, 1000)) {
            tx.insert(schema.categories)
                .values(chunk)
                .onConflictDoNothing({
                    target: [
                        schema.categories.playlistId,
                        schema.categories.type,
                        schema.categories.xtreamId,
                    ],
                })
                .run();
        }
    });
}

export async function hasCategories(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series'
): Promise<boolean> {
    const result = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type)
            )
        );

    return result[0].count > 0;
}

export async function getCategories(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series',
    capturePhase?: DatabaseOperationPerformancePhaseCapture,
    snapshot?: CategorySelectionSnapshot
) {
    // Startup refresh retains category IDs and stores the new provider order.
    // Older rows and first imports are already numbered in provider order.
    const selected =
        snapshot === undefined
            ? undefined
            : (
                  await selectedXtreamCategoryCondition(
                      db,
                      singleCategoryPolicy(snapshot)
                  )
              )?.(false, false);
    // A linked result is visible by its profile's choice. Keep the saved
    // device-local hidden bit untouched for standalone and management reads.
    const query = db
        .select(
            selected
                ? {
                      ...categoryWireShape,
                      hidden: sql<boolean>`0`.mapWith(schema.categories.hidden),
                  }
                : categoryWireShape
        )
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type),
                selected ?? eq(schema.categories.hidden, false),
                unlockedCategoryCondition()
            )
        )
        .orderBy(
            sql`coalesce(${schema.categories.providerOrder}, ${schema.categories.id})`,
            schema.categories.id
        );

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CATEGORIES_READ,
              async () => query,
              (rows) => ({ itemCount: rows.length })
          )
        : query;
}

export async function saveCategories(
    db: AppDatabase,
    playlistId: string,
    categories: XtreamCategoryInput[],
    type: 'live' | 'movies' | 'series',
    hiddenCategoryXtreamIds?: number[],
    lockedCategoryXtreamIds?: number[],
    capturePhase?: DatabaseOperationPerformancePhaseCapture,
    retainedCategoryIds?: [number, number][]
): Promise<{ success: boolean }> {
    if (!categories || categories.length === 0) {
        return { success: true };
    }

    const existingCategories = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type)
            )
        );

    // Saved categories stay as they are unless a refresh kept the rows to
    // merge the new answer into them (see xtream-catalog-merge-state.ts).
    const saved = (existingCategories[0]?.count ?? 0) > 0;
    const merging =
        saved &&
        isXtreamCatalogMergeArmed(
            db,
            playlistId,
            type === 'movies' ? 'movie' : type
        );
    if (saved && !merging) {
        recoverRawCategoryIds(db, playlistId, type, categories);
        return { success: true };
    }
    // An empty list records the provider's order without naming row IDs:
    // the merge finds each kept category by its provider ID.
    if (merging) retainedCategoryIds = [];
    const write = (rows: XtreamCategoryValue[]) =>
        merging
            ? mergeXtreamCategories(db, playlistId, type, rows)
            : insertXtreamCategories(db, rows);

    const values = capturePhase
        ? capturePhase.captureSync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.NORMALIZE_CATEGORIES,
              () =>
                  normalizeXtreamCategories(
                      playlistId,
                      categories,
                      type,
                      hiddenCategoryXtreamIds,
                      lockedCategoryXtreamIds,
                      retainedCategoryIds
                  ),
              (result) => ({ itemCount: result.length })
          )
        : normalizeXtreamCategories(
              playlistId,
              categories,
              type,
              hiddenCategoryXtreamIds,
              lockedCategoryXtreamIds,
              retainedCategoryIds
          );

    if (values.length === 0) {
        return { success: true };
    }

    if (capturePhase) {
        await capturePhase.captureAsync(
            XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
            () => write(values),
            () => ({ itemCount: values.length })
        );
    } else {
        await write(values);
    }

    return { success: true };
}

export async function getAllCategories(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series'
) {
    const categories = await db
        .select({
            ...categoryWireShape,
            rawCategoryId: schema.categories.rawCategoryId,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, type)
            )
        )
        .orderBy(sql`name COLLATE NOCASE`);
    // Old caches and collapsed decimal aliases have no authoritative ID.
    // The editor must never synthesize one from the numeric lock index.
    return categories.map(({ rawCategoryId, ...row }) => {
        const raw = rawCategoryEvidence(rawCategoryId);
        return raw !== null && Number(raw) === row.xtream_id
            ? { ...row, rawCategoryId: raw }
            : row;
    });
}

export async function updateCategoryVisibility(
    db: AppDatabase,
    categoryIds: number[],
    hidden: boolean,
    explicit = false
): Promise<{ success: boolean; explicitRecorded?: true }> {
    if (categoryIds.length === 0) {
        return { success: true };
    }
    if (explicit === true) {
        updateExplicitCategoryVisibility(db, categoryIds, hidden);
        return { success: true, explicitRecorded: true };
    }

    await db
        .update(schema.categories)
        .set({ hidden })
        .where(inArray(schema.categories.id, categoryIds));

    return { success: true };
}

/**
 * Re-stamps the parental lock index for one playlist and category type from
 * the renderer's lock store: listed provider ids become locked, every other
 * row of that playlist/type is unlocked. Idempotent by construction, so the
 * renderer can replay the store after a refresh or a backup restore.
 */
export async function setCategoryLocks(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series',
    lockedXtreamIds: number[]
): Promise<{ success: boolean }> {
    const scope = and(
        eq(schema.categories.playlistId, playlistId),
        eq(schema.categories.type, type)
    );
    const lockedIds = [
        ...new Set(lockedXtreamIds.filter((id) => Number.isInteger(id))),
    ];

    // One transaction: a re-stamp that fails after the clear would otherwise
    // leave every category of this playlist/type unlocked while the lock
    // store still lists the intended locks. `.run()` (synchronous), not
    // `.execute()`: see playback-position.operations.ts.
    await db.transaction(() => {
        db.update(schema.categories).set({ locked: false }).where(scope).run();

        if (lockedIds.length > 0) {
            db.update(schema.categories)
                .set({ locked: true })
                .where(
                    and(scope, inArray(schema.categories.xtreamId, lockedIds))
                )
                .run();
        }
    });

    return { success: true };
}
