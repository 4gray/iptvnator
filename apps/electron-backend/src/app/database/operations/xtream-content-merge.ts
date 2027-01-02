import { and, eq, inArray, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { CONTENT_ROWS_PER_TRANSACTION } from './catalog-deletion';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
    reportOperationProgress,
} from './operation-control';
import { disarmXtreamCatalogMerge } from './xtream-catalog-merge-state';
import {
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';
import {
    type ContentMergePlan,
    type ContentMergeUpdate,
    planContentMerge,
    type StoredContentRow,
} from './xtream-content-merge-plan';

type ContentType = XtreamContentValue['type'];
type MergeTransaction = Pick<
    AppDatabase,
    'select' | 'insert' | 'update' | 'delete' | 'run'
>;
type MergeStep = (tx: MergeTransaction) => void;

/**
 * Removed, changed and new rows each touch the title index and every content
 * index, like a row of an import, so a commit holds as many of them as a
 * commit of an import does. A position is a single integer on a row no index
 * covers (0.3 s per 100,000 rows), so a commit may move forty times as many;
 * a genre and a raw category ID are short texts on such a row and are written
 * the same way.
 */
const MERGE_ROWS = CONTENT_ROWS_PER_TRANSACTION;
const MERGE_POSITIONS = 40 * CONTENT_ROWS_PER_TRANSACTION;
const ROWS_PER_STATEMENT = 100;
const IDS_PER_STATEMENT = 500;
const POSITIONS_PER_STATEMENT = 5000;

function categoryType(type: ContentType): 'live' | 'movies' | 'series' {
    return type === 'movie' ? 'movies' : type;
}

/** The source's categories first: see `buildContentListQuery`. */
function readStoredRows(
    tx: MergeTransaction,
    playlistId: string,
    type: ContentType
): StoredContentRow[] {
    return tx
        .select({
            id: schema.content.id,
            categoryId: schema.content.categoryId,
            rawCategoryId: schema.content.rawCategoryId,
            xtreamId: schema.content.xtreamId,
            title: schema.content.title,
            rating: schema.content.rating,
            added: schema.content.added,
            catalogAdded: schema.content.catalogAdded,
            posterUrl: schema.content.posterUrl,
            epgChannelId: schema.content.epgChannelId,
            tvArchive: schema.content.tvArchive,
            tvArchiveDuration: schema.content.tvArchiveDuration,
            directSource: schema.content.directSource,
            genre: schema.content.genre,
            providerOrder: schema.content.providerOrder,
        })
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(
            and(
                eq(schema.content.categoryId, schema.categories.id),
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, categoryType(type)),
                eq(schema.content.type, type)
            )
        )
        .all();
}

/**
 * A renamed row loses the metadata a detail view resolved for the old title,
 * as it did when a refresh replaced the row; an unchanged title keeps it.
 */
function providerColumns({ value, titleChanged }: ContentMergeUpdate) {
    return {
        title: value.title,
        rawCategoryId: value.rawCategoryId ?? null,
        rating: value.rating,
        added: value.added,
        catalogAdded: value.catalogAdded ?? null,
        posterUrl: value.posterUrl,
        epgChannelId: value.epgChannelId ?? null,
        tvArchive: value.tvArchive ?? null,
        tvArchiveDuration: value.tvArchiveDuration ?? null,
        directSource: value.directSource ?? null,
        genre: value.genre ?? null,
        ...(titleChanged
            ? {
                  tmdbId: null,
                  releaseYear: null,
                  originalTitle: null,
                  backdropUrl: null,
              }
            : {}),
    };
}

function fitsOneCommit(plan: ContentMergePlan): boolean {
    const rows =
        plan.deletes.length + plan.updates.length + plan.inserts.length;
    return (
        rows <= MERGE_ROWS &&
        plan.positions.length + plan.details.length <= MERGE_POSITIONS
    );
}

/**
 * The plan as commits of a bounded size, in an order that never has two rows
 * with the same provider ID: removals, then changes, then positions and
 * details, then additions.
 */
function mergeSteps(plan: ContentMergePlan): MergeStep[] {
    return [
        ...chunkValues(plan.deletes, MERGE_ROWS).map<MergeStep>(
            (ids) => (tx) => {
                for (const chunk of chunkValues(ids, IDS_PER_STATEMENT)) {
                    tx.delete(schema.content)
                        .where(inArray(schema.content.id, chunk))
                        .run();
                }
            }
        ),
        ...chunkValues(plan.updates, MERGE_ROWS).map<MergeStep>(
            (updates) => (tx) => {
                for (const update of updates) {
                    tx.update(schema.content)
                        .set(providerColumns(update))
                        .where(eq(schema.content.id, update.id))
                        .run();
                }
            }
        ),
        // One statement per chunk: the pairs travel as JSON, so SQLite
        // neither prepares nor steps a statement per row.
        ...chunkValues(plan.positions, MERGE_POSITIONS).map<MergeStep>(
            (positions) => (tx) => {
                for (const pairs of chunkValues(
                    positions,
                    POSITIONS_PER_STATEMENT
                )) {
                    tx.run(sql`UPDATE content
                        SET provider_order = pair.value ->> 1
                        FROM json_each(${JSON.stringify(pairs)}) AS pair
                        WHERE content.id = pair.value ->> 0`);
                }
            }
        ),
        ...chunkValues(plan.details, MERGE_POSITIONS).map<MergeStep>(
            (details) => (tx) => {
                for (const rows of chunkValues(
                    details,
                    POSITIONS_PER_STATEMENT
                )) {
                    tx.run(sql`UPDATE content
                        SET genre = detail.value ->> 1,
                            raw_category_id = detail.value ->> 2
                        FROM json_each(${JSON.stringify(rows)}) AS detail
                        WHERE content.id = detail.value ->> 0`);
                }
            }
        ),
        ...chunkValues(plan.inserts, MERGE_ROWS).map<MergeStep>(
            (rows) => (tx) => {
                for (const chunk of chunkValues(rows, ROWS_PER_STATEMENT)) {
                    tx.insert(schema.content).values(chunk).run();
                }
            }
        ),
    ];
}

/**
 * Brings the saved rows of one content type in line with the provider's new
 * answer by writing only what differs: rows keep their IDs, so favorites,
 * history and saved metadata stay attached, and a catalog with 1% changed
 * costs 1% of the writes.
 *
 * A difference that fits one commit is read and written in a single
 * transaction: a reader sees the old list or the new one, and a failure
 * leaves the old one. A larger difference is written in several commits with
 * a checkpoint between them, like an import. A failure or a cancellation in
 * between leaves a list that is partly new, which the caller's import status
 * marks as unfinished.
 *
 * Returns the number of rows the type holds afterwards.
 */
async function mergeXtreamContent(
    db: AppDatabase,
    playlistId: string,
    type: ContentType,
    values: XtreamContentValue[],
    control?: OperationControl
): Promise<number> {
    await checkpointOperation(control);
    const { count, pending } = db.transaction(
        (tx) => {
            const plan = planContentMerge(
                readStoredRows(tx, playlistId, type),
                values
            );
            const steps = mergeSteps(plan);
            const atOnce = fitsOneCommit(plan);
            if (atOnce) steps.forEach((step) => step(tx));
            return { count: plan.count, pending: atOnce ? [] : steps };
        },
        { behavior: 'immediate' }
    );
    for (const step of pending) {
        await checkpointOperation(control);
        db.transaction(step, { behavior: 'immediate' });
    }
    await reportOperationProgress(control, {
        phase: 'saving-content',
        current: values.length,
        total: values.length,
        increment: values.length,
    });
    return count;
}

/**
 * Writes one content type's answer and returns the rows the type holds for
 * it: merged into the kept rows when a refresh armed that, imported
 * otherwise. Either way the merge is no longer armed afterwards.
 */
export async function writeXtreamContent(
    db: AppDatabase,
    playlistId: string,
    type: ContentType,
    values: XtreamContentValue[],
    merging: boolean,
    control?: OperationControl
): Promise<{ success: boolean; count: number }> {
    if (!merging) return writeXtreamContentValues(db, values, control);
    const count = await mergeXtreamContent(
        db,
        playlistId,
        type,
        values,
        control
    );
    disarmXtreamCatalogMerge(db, playlistId, [type]);
    return { success: true, count };
}
