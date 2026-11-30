import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { ContentMetadataPatch } from '@iptvnator/shared/interfaces';
import { normalizeXtreamFavoriteIdentity } from '@iptvnator/shared/interfaces/favorites-sync';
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
    excludeLocked?: boolean
) {
    const conditions = [
        eq(schema.content.xtreamId, xtreamId),
        eq(schema.categories.playlistId, playlistId),
        ...(excludeLocked ? [unlockedCategoryCondition()] : []),
    ];
    if (contentType) conditions.push(eq(schema.content.type, contentType));
    if (categoryId !== undefined) {
        if (!Number.isSafeInteger(categoryId) || categoryId <= 0) return null;
        conditions.push(eq(schema.content.categoryId, categoryId));
    }
    const { tmdbId, releaseYear } = normalizeXtreamFavoriteIdentity(identity);
    const corroborated =
        tmdbId != null && releaseYear != null
            ? sql`${schema.content.tmdbId} = ${tmdbId} AND ${schema.content.corroboratedReleaseYear} = ${releaseYear}`
            : sql`0`;
    if (tmdbId != null)
        conditions.push(
            sql`(${schema.content.tmdbId} IS NULL OR ${schema.content.tmdbId} = ${tmdbId})`
        );
    if (releaseYear != null)
        conditions.push(
            sql`(${schema.content.releaseYear} IS NULL OR ${schema.content.releaseYear} = ${releaseYear} OR (${corroborated}))`
        );
    const rankedYear = sql<
        number | null
    >`COALESCE(${schema.content.releaseYear}, ${schema.content.catalogReleaseYear})`;
    const query = db
        .select({
            ...selectContentFields(),
            tmdb_id: schema.content.tmdbId,
            release_year: schema.content.releaseYear,
            catalog_release_year: schema.content.catalogReleaseYear,
            corroborated_release_year: schema.content.corroboratedReleaseYear,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(and(...conditions));
    if (tmdbId != null || releaseYear != null) {
        const confirmed = and(
            tmdbId != null ? eq(schema.content.tmdbId, tmdbId) : sql`1`,
            releaseYear != null
                ? eq(schema.content.releaseYear, releaseYear)
                : sql`1`
        );
        const catalogYearMatches =
            releaseYear == null
                ? sql`NULL`
                : sql`CASE WHEN ${rankedYear} = ${releaseYear} THEN 2 WHEN ${rankedYear} IS NULL THEN 1 ELSE 0 END`;
        const tmdbMatches =
            tmdbId == null ? sql`NULL` : eq(schema.content.tmdbId, tmdbId);
        return (
            (
                await query
                    .orderBy(
                        sql`CASE WHEN ${confirmed} THEN 2 WHEN ${corroborated} THEN 1 ELSE 0 END DESC`,
                        sql`${tmdbMatches} DESC NULLS LAST`,
                        sql`${catalogYearMatches} DESC`,
                        asc(schema.content.id)
                    )
                    .limit(1)
            )[0] ?? null
        );
    }
    return (await query.limit(1))[0] ?? null;
}
