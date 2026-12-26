import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import {
    selectedXtreamCategoryCondition,
    singleCategoryPolicy,
} from './search-category-selection';
import * as schema from '@iptvnator/shared/database/schema';
import {
    XTREAM_DATABASE_PERFORMANCE_PHASE,
    type XtreamContentTextRead,
} from '@iptvnator/shared/interfaces';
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
    type: ContentListType,
    selected?: SQL
) {
    const conditions = [
        ...contentListConditions(playlistId, type),
        ...(selected ? [selected] : []),
    ];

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

/** A head is one screen of cards; a larger ask is not a head. */
const MAX_CONTENT_HEAD_ROWS = 200;

/**
 * The first rows of a saved movie or series list, for a screen that paints
 * them before the whole list has crossed two process boundaries. Empty unless
 * the type's import has completed: a partly written list has no first page
 * worth showing. Empty for live and for a limit that is not one screen.
 *
 * The order is the one the catalog view sorts by when nothing else is chosen
 * (`sortByMode` with `date-desc` in the renderer): the catalog date, then the
 * provider's order. Hidden categories are left out, as the view leaves them
 * out, so the page is full. The whole-list read above keeps its own order;
 * the renderer sorts that list itself.
 */
export async function getContentHead(
    db: AppDatabase,
    playlistId: string,
    type: string,
    limit: number,
    snapshot?: CategorySelectionSnapshot
) {
    const rows = Math.trunc(Number(limit));
    if (
        (type !== 'movie' && type !== 'series') ||
        !(rows >= 1 && rows <= MAX_CONTENT_HEAD_ROWS)
    ) {
        return [];
    }
    // Resolve selection before checking the completed import, so an in-flight
    // refresh cannot publish a first page from partly merged rows.
    const selected =
        snapshot === undefined
            ? undefined
            : (
                  await selectedXtreamCategoryCondition(
                      db,
                      singleCategoryPolicy(snapshot)
                  )
              )?.();
    const status = db
        .select({ value: schema.appState.value })
        .from(schema.appState)
        .where(
            eq(
                schema.appState.key,
                `xtream-import-status:${playlistId}:${type}`
            )
        )
        .get();
    if (status?.value !== 'completed') return [];

    return db
        .select(contentListFields(type))
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(
            and(
                eq(schema.content.categoryId, schema.categories.id),
                ...contentListConditions(playlistId, type),
                selected ?? sql`coalesce(${schema.categories.hidden}, 0) = 0`
            )
        )
        .orderBy(
            sql`coalesce(${schema.content.catalogAdded}, CAST(${schema.content.added} AS INTEGER) * 1000, 0) DESC`,
            ...providerOrder()
        )
        .limit(rows);
}

export async function getContent(
    db: AppDatabase,
    playlistId: string,
    type: ContentListType,
    capturePhase?: DatabaseOperationPerformancePhaseCapture,
    snapshot?: CategorySelectionSnapshot
) {
    const selected =
        snapshot === undefined
            ? undefined
            : (
                  await selectedXtreamCategoryCondition(
                      db,
                      singleCategoryPolicy(snapshot)
                  )
              )?.();
    const query = buildContentListQuery(db, playlistId, type, selected);

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
              async () => query,
              (rows) => ({ itemCount: rows.length })
          )
        : query;
}

/**
 * The rows of a list read as one JSON array, with their count
 * (`XtreamContentTextRead`): the form in which a full list crosses to the
 * page without being copied row by row at every boundary. The rows hold
 * numbers, strings and `null` only, so the page's parse gives the same
 * objects.
 */
export function contentRowsAsText(
    rows: readonly unknown[]
): XtreamContentTextRead {
    return { rowsText: JSON.stringify(rows), count: rows.length };
}
