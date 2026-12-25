import { and, asc, desc, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { XTREAM_DATABASE_PERFORMANCE_PHASE } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { unlockedCategoryCondition } from '../parental-lock-state';
import { selectContentFields } from './content-fields';
import type { DatabaseOperationPerformancePhaseCapture } from './performance-phase-capture';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

type ContentListType = 'live' | 'movie' | 'series';

/** Kill switch, remove after 0.28: `=1` restores the type-first read. */
function isSourceFirstCatalogReadEnabled(): boolean {
    return process.env['IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ'] !== '1';
}

function contentListFields(type: ContentListType) {
    const fields = selectContentFields();
    return type === 'live'
        ? fields
        : {
              ...fields,
              catalog_added: schema.content.catalogAdded,
              genre: schema.content.genre,
              provider_order: schema.content.providerOrder,
          };
}

/**
 * The provider's order. A first import numbers the rows in it, so their IDs
 * carry it; a refresh that merged into kept rows stores it in
 * `provider_order`, for every row of the type at once.
 */
function providerOrder() {
    return [
        sql`coalesce(${schema.content.providerOrder}, ${schema.content.id})`,
        asc(schema.content.id),
    ];
}

function contentListConditions(playlistId: string, type: ContentListType) {
    return [
        eq(schema.categories.playlistId, playlistId),
        eq(schema.content.type, type),
        enabledXtreamCatalogCondition(),
        unlockedCategoryCondition(),
    ];
}

/**
 * One source's saved list of a content type, live in provider order and
 * movies and series newest first.
 *
 * `content` has no source column, so left to the planner the join starts
 * from `idx_content_type_added (type)` and walks that type's rows of every
 * source to keep one source's. CROSS JOIN is SQLite's documented way to fix
 * the join order: the source's categories are the outer loop, and the cost
 * follows the rows returned instead of the size of the library. The sort
 * then needs its tiebreaker spelled out: the index walk returned equal
 * `added` values newest row first, which `id DESC` keeps.
 */
export function buildContentListQuery(
    db: AppDatabase,
    playlistId: string,
    type: ContentListType
) {
    const conditions = contentListConditions(playlistId, type);

    if (!isSourceFirstCatalogReadEnabled()) {
        const typeFirst = db
            .select(contentListFields(type))
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(and(...conditions));

        return type === 'live'
            ? typeFirst.orderBy(...providerOrder())
            : typeFirst.orderBy(desc(schema.content.added));
    }

    const sourceFirst = db
        .select(contentListFields(type))
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(
            and(
                eq(schema.content.categoryId, schema.categories.id),
                ...conditions
            )
        );

    return type === 'live'
        ? sourceFirst.orderBy(...providerOrder())
        : sourceFirst.orderBy(
              desc(schema.content.added),
              desc(schema.content.id)
          );
}

export async function getContent(
    db: AppDatabase,
    playlistId: string,
    type: ContentListType,
    capturePhase?: DatabaseOperationPerformancePhaseCapture
) {
    const query = buildContentListQuery(db, playlistId, type);

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
              async () => query,
              (rows) => ({ itemCount: rows.length })
          )
        : query;
}
