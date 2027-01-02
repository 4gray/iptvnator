import { eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { chunkValues } from './operation-control';
import type { XtreamContentValue } from './xtream-content-operation-steps';

/**
 * Set-based writes of catalog rows. The rows of a statement travel as one
 * JSON text and SQLite unpacks them, so nothing is built, prepared or bound
 * per row: rendering multi-row `VALUES` through Drizzle took a third of a
 * large import. The title index also flushes its buffer once per statement
 * instead of once per 100 rows.
 */
const ROWS_PER_STATEMENT = 5000;

type ContentTransaction = Pick<AppDatabase, 'run' | 'insert' | 'update'>;

/** Kill switch, remove after 0.28: `=1` restores statements built per row. */
function writesRowSets(): boolean {
    return process.env['IPTVNATOR_DISABLE_XTREAM_SET_WRITES'] !== '1';
}

export type XtreamContentInsert = XtreamContentValue & {
    readonly providerOrder?: number;
};

/**
 * A lone surrogate is not valid UTF-8. Binding a string replaces it, while
 * SQLite's JSON reader would store its raw bytes.
 */
function text(value: unknown): string | null {
    return value === null || value === undefined
        ? null
        : String(value).replace(/\p{Surrogate}/gu, '\uFFFD');
}

/** The provider's columns without the title, which alone has an index. */
function providerValues(value: XtreamContentValue) {
    return [
        text(value.rawCategoryId),
        text(value.rating),
        text(value.added),
        value.catalogAdded ?? null,
        text(value.posterUrl),
        text(value.epgChannelId),
        value.tvArchive ?? null,
        value.tvArchiveDuration ?? null,
        text(value.directSource),
        text(value.genre),
    ];
}

function runInChunks<T>(
    tx: ContentTransaction,
    values: T[],
    toRow: (value: T) => unknown[],
    statement: (rows: string) => SQL
): void {
    for (const chunk of chunkValues(values, ROWS_PER_STATEMENT)) {
        tx.run(statement(JSON.stringify(chunk.map(toRow))));
    }
}

/**
 * Inserts rows in the given order, so their IDs follow the provider's order.
 * Of two rows with the same category, type and provider ID the first stays.
 */
export function insertXtreamContentRows(
    tx: ContentTransaction,
    values: XtreamContentInsert[]
): void {
    if (!writesRowSets()) return insertRowByRow(tx, values);
    runInChunks(
        tx,
        values,
        (value) => [
            ...providerValues(value),
            text(value.title),
            value.categoryId,
            value.xtreamId,
            value.type,
            value.providerOrder ?? null,
        ],
        (rows) => sql`INSERT INTO content (
                raw_category_id, rating, added, catalog_added, poster_url,
                epg_channel_id, tv_archive, tv_archive_duration,
                direct_source, genre, title, category_id, xtream_id, type,
                provider_order
            )
            SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3,
                value ->> 4, value ->> 5, value ->> 6, value ->> 7,
                value ->> 8, value ->> 9, value ->> 10, value ->> 11,
                value ->> 12, value ->> 13, value ->> 14
            FROM json_each(${rows}) WHERE true
            ON CONFLICT (category_id, type, xtream_id) DO NOTHING`
    );
}

/**
 * Overwrites the provider's columns of saved rows. A renamed row loses the
 * metadata a detail view resolved for the old title, as it did when a refresh
 * replaced the row. A row that keeps its title leaves that column out of the
 * statement: naming it would re-index the title for a changed rating.
 */
export function updateXtreamContentRows(
    tx: ContentTransaction,
    updates: { readonly id: number; readonly value: XtreamContentValue }[],
    renamed: boolean
): void {
    if (!writesRowSets()) return updateRowByRow(tx, updates, renamed);
    const title = renamed
        ? sql`title = item.value ->> 11, tmdb_id = NULL, release_year = NULL,
            original_title = NULL, backdrop_url = NULL,`
        : sql``;
    runInChunks(
        tx,
        updates,
        ({ id, value }) => [
            ...providerValues(value),
            id,
            ...(renamed ? [text(value.title)] : []),
        ],
        (rows) => sql`UPDATE content SET ${title}
                raw_category_id = item.value ->> 0,
                rating = item.value ->> 1,
                added = item.value ->> 2,
                catalog_added = item.value ->> 3,
                poster_url = item.value ->> 4,
                epg_channel_id = item.value ->> 5,
                tv_archive = item.value ->> 6,
                tv_archive_duration = item.value ->> 7,
                direct_source = item.value ->> 8,
                genre = item.value ->> 9
            FROM json_each(${rows}) AS item
            WHERE content.id = item.value ->> 10`
    );
}

/** The statements before row sets, kept for the kill switch only. */
function insertRowByRow(
    tx: ContentTransaction,
    values: XtreamContentInsert[]
): void {
    for (const chunk of chunkValues(values, 100)) {
        tx.insert(schema.content).values(chunk).onConflictDoNothing().run();
    }
}

function updateRowByRow(
    tx: ContentTransaction,
    updates: { readonly id: number; readonly value: XtreamContentValue }[],
    renamed: boolean
): void {
    for (const { id, value } of updates) {
        tx.update(schema.content)
            .set({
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
                ...(renamed
                    ? {
                          tmdbId: null,
                          releaseYear: null,
                          originalTitle: null,
                          backdropUrl: null,
                      }
                    : {}),
            })
            .where(eq(schema.content.id, id))
            .run();
    }
}
