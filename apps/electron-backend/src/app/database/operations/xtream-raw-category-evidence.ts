import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { isXtreamCatalogMergeArmed } from './xtream-catalog-merge-state';

type XtreamCategoryInput = {
    category_name: string;
    category_id: string | number;
};

/** Numeric storage is legacy compatibility only; never infer a raw identity from it. */
export function rawCategoryEvidence(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const raw = String(value);
    return /^\d{1,128}$/.test(raw) && Number.isSafeInteger(Number(raw))
        ? raw
        : null;
}

/** Only an exact provider ID which maps uniquely to the local numeric category
 * row is recoverable. Distinct IDs collapsed by the old parser stay unknown. */
export function exactRawCategoryIds(categories: XtreamCategoryInput[]) {
    const ids = new Map<number, { raw: string; name: string } | null>();
    for (const category of categories) {
        const numeric = Number.parseInt(String(category.category_id), 10);
        const raw = rawCategoryEvidence(category.category_id);
        if (Number.isNaN(numeric)) continue;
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

export function recoverRawCategoryIds(
    db: AppDatabase,
    playlistId: string,
    categories: XtreamCategoryInput[],
    type: 'live' | 'movies' | 'series'
) {
    if (
        isXtreamCatalogMergeArmed(
            db,
            playlistId,
            type === 'movies' ? 'movie' : type
        )
    )
        return;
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
            // An exact raw witness survives a rename. A numeric-only cache
            // also needs a matching name before it can acquire its first ID.
            if (witness && witness.raw === row.rawCategoryId) continue;
            const raw =
                witness &&
                row.rawCategoryId === null &&
                witness.name === row.name
                    ? witness.raw
                    : '';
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
