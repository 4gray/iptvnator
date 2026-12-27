import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    normalizeContentMetadataPatch,
    type ContentMetadataPatch,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { unlockedCategoryCondition } from '../parental-lock-state';
import { selectContentFields } from './content-fields';

/** Typed lookup prefers a fully confirming duplicate; legacy calls retain their old semantics. */
export async function getContentByXtreamId(
    db: AppDatabase,
    xtreamId: number,
    playlistId: string,
    contentType?: 'live' | 'movie' | 'series',
    identity?: ContentMetadataPatch,
    categoryId?: number,
    excludeLocked?: boolean,
    fallbackToUniqueCategory?: boolean
) {
    const conditions = [
        eq(schema.content.xtreamId, xtreamId),
        eq(schema.categories.playlistId, playlistId),
        ...(excludeLocked ? [unlockedCategoryCondition()] : []),
    ];
    if (contentType) conditions.push(eq(schema.content.type, contentType));
    if (
        categoryId !== undefined &&
        (!Number.isSafeInteger(categoryId) || categoryId <= 0)
    )
        return null;
    const patch = identity ? normalizeContentMetadataPatch(identity) : null;
    if (patch?.tmdbId != null)
        conditions.push(
            sql`(${schema.content.tmdbId} IS NULL OR ${schema.content.tmdbId} = ${patch.tmdbId})`
        );
    if (patch?.releaseYear != null)
        conditions.push(
            sql`(${schema.content.releaseYear} IS NULL OR ${schema.content.releaseYear} = ${patch.releaseYear})`
        );
    const select = () =>
        db
            .select({
                ...selectContentFields(),
                tmdb_id: schema.content.tmdbId,
                release_year: schema.content.releaseYear,
                original_title: schema.content.originalTitle,
            })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            );
    const categoryConditions =
        categoryId === undefined
            ? conditions
            : [...conditions, eq(schema.content.categoryId, categoryId)];
    const query = select().where(and(...categoryConditions));
    if (categoryId !== undefined && fallbackToUniqueCategory) {
        const preferred = (await query.limit(1))[0];
        if (preferred) return preferred;
        const other = await select()
            .where(and(...conditions))
            .limit(2);
        return other.length === 1 ? other[0] : null;
    }
    if (patch?.tmdbId != null || patch?.releaseYear != null) {
        const confirmed = and(
            patch.tmdbId != null
                ? eq(schema.content.tmdbId, patch.tmdbId)
                : sql`1`,
            patch.releaseYear != null
                ? eq(schema.content.releaseYear, patch.releaseYear)
                : sql`1`
        );
        return (
            (
                await query
                    .orderBy(sql`${confirmed} DESC`, asc(schema.content.id))
                    .limit(1)
            )[0] ?? null
        );
    }
    return (await query.limit(1))[0] ?? null;
}
