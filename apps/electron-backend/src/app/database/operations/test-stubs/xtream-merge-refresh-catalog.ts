import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../../database.types';
import { saveCategories } from '../category.operations';
import { saveContent } from '../content.operations';
import { setAppState } from '../playlist.operations';
import {
    deleteXtreamContent,
    restoreXtreamUserData,
} from '../xtream.operations';

/** A synthetic provider answer for the movie section of one source. */
export interface MovieAnswer {
    readonly categories: { category_id: string; category_name: string }[];
    readonly streams: Record<string, unknown>[];
}

export interface Film {
    readonly id: number;
    readonly category: number;
    readonly name?: string;
    readonly icon?: string;
}

export function answer(
    categories: readonly (number | [number, string])[],
    films: readonly Film[]
): MovieAnswer {
    return {
        categories: categories.map((entry) => {
            const [id, name] =
                typeof entry === 'number'
                    ? [entry, `Synthetic Films ${entry}`]
                    : entry;
            return { category_id: String(id), category_name: name };
        }),
        streams: films.map(({ id, category, name, icon }) => ({
            stream_id: id,
            name: name ?? `Synthetic Film ${id}`,
            category_id: String(category),
            added: String(1_700_000_000 + id),
            rating: '7.1',
            stream_icon: icon ?? `https://art.example.test/${id}.jpg`,
        })),
    };
}

const statusKey = (playlistId: string) =>
    `xtream-import-status:${playlistId}:movie`;

/** A first import, as into a source that has no saved catalog. */
export async function importMovies(
    db: AppDatabase,
    playlistId: string,
    movies: MovieAnswer
): Promise<void> {
    await saveCategories(db, playlistId, movies.categories, 'movies');
    await saveContent(db, playlistId, movies.streams, 'movie');
    await setAppState(db, statusKey(playlistId), 'completed');
}

/** The worker calls of one refresh, in the order the renderer makes them. */
export async function refreshMovies(
    db: AppDatabase,
    playlistId: string,
    movies: MovieAnswer,
    retainRows = true
): Promise<{ success: boolean; count: number }> {
    const parked = await deleteXtreamContent(
        db,
        playlistId,
        undefined,
        undefined,
        ['movie'],
        undefined,
        retainRows
    );
    await setAppState(db, statusKey(playlistId), 'importing');
    await saveCategories(
        db,
        playlistId,
        movies.categories,
        'movies',
        parked.hiddenCategories.map(({ xtreamId }) => xtreamId),
        []
    );
    const saved = await saveContent(db, playlistId, movies.streams, 'movie');
    await setAppState(db, statusKey(playlistId), 'completed');
    await restoreXtreamUserData(db, playlistId, [], parked.recentlyViewed);
    return saved;
}

export interface CatalogRow {
    readonly category: number;
    readonly item: number;
    readonly title: string;
    readonly rating: string | null;
    readonly added: string | null;
    readonly catalogAdded: number | null;
    readonly poster: string | null;
}

/** The movie rows of a source in the order every reader lists them. */
export function movieCatalog(
    db: AppDatabase,
    playlistId: string
): CatalogRow[] {
    return db.all<CatalogRow>(sql`
        SELECT owner.xtream_id AS category, c.xtream_id AS item, c.title,
            c.rating, c.added, c.catalog_added AS catalogAdded,
            c.poster_url AS poster
        FROM categories owner INNER JOIN content c ON c.category_id = owner.id
        WHERE owner.playlist_id = ${playlistId} AND c.type = 'movie'
        ORDER BY coalesce(c.provider_order, c.id), c.id`);
}

export interface CategoryRow {
    readonly id: number;
    readonly xtreamId: number;
    readonly name: string;
    readonly hidden: number;
}

/** The movie categories of a source in provider order. */
export function movieCategories(
    db: AppDatabase,
    playlistId: string
): CategoryRow[] {
    return db.all<CategoryRow>(sql`
        SELECT id, xtream_id AS xtreamId, name, hidden FROM categories
        WHERE playlist_id = ${playlistId} AND type = 'movies'
        ORDER BY coalesce(provider_order, id)`);
}

/** Row ID of each movie of a source, by provider ID. */
export function movieRowIds(
    db: AppDatabase,
    playlistId: string
): Map<number, number> {
    return new Map(
        db
            .all<{ item: number; id: number }>(
                sql`
            SELECT c.xtream_id AS item, c.id FROM content c
            INNER JOIN categories owner ON owner.id = c.category_id
            WHERE owner.playlist_id = ${playlistId} AND c.type = 'movie'`
            )
            .map(({ item, id }) => [item, id])
    );
}

export function mergeArmed(
    db: AppDatabase,
    playlistId: string,
    type = 'movie'
): boolean {
    return (
        db.all(sql`SELECT 1 FROM app_state
            WHERE key = ${`xtream-catalog-merge:${playlistId}:${type}`}`)
            .length > 0
    );
}

export type ContentWrites = Partial<
    Record<'insert' | 'update' | 'delete', number>
>;

/**
 * Counts every row the catalog table gains, loses or has changed, through
 * triggers of this connection only. Returns a reader that also resets it.
 */
export function countContentWrites(db: AppDatabase): () => ContentWrites {
    db.run(sql`CREATE TEMP TABLE content_writes (kind TEXT NOT NULL)`);
    for (const kind of ['insert', 'update', 'delete'] as const) {
        db.run(
            sql.raw(`CREATE TEMP TRIGGER count_content_${kind}
                AFTER ${kind.toUpperCase()} ON main.content BEGIN
                    INSERT INTO content_writes VALUES ('${kind}');
                END`)
        );
    }
    return () => {
        const rows = db.all<{ kind: keyof ContentWrites; rows: number }>(
            sql`SELECT kind, count(*) AS rows FROM content_writes GROUP BY kind`
        );
        db.run(sql`DELETE FROM content_writes`);
        return Object.fromEntries(rows.map(({ kind, rows }) => [kind, rows]));
    };
}

/** Counts only real raw-category proof transitions, not no-op UPDATEs. */
export function countRawCategoryProofTransitions(db: AppDatabase) {
    db.run(sql`CREATE TEMP TABLE raw_category_proof_writes (
        item INTEGER NOT NULL, old_raw TEXT, new_raw TEXT
    )`);
    db.run(sql`CREATE TEMP TRIGGER count_raw_category_proof_update
        AFTER UPDATE OF raw_category_id ON main.content
        WHEN old.raw_category_id IS NOT new.raw_category_id BEGIN
            INSERT INTO raw_category_proof_writes
            VALUES (new.xtream_id, old.raw_category_id, new.raw_category_id);
        END`);
    return () =>
        db.all<{ item: number; from: string | null; to: string | null }>(sql`
            SELECT item, old_raw AS "from", new_raw AS "to"
            FROM raw_category_proof_writes
            ORDER BY item, old_raw IS NULL
        `);
}

/** Throws unless the title index holds exactly the titles of the rows. */
export function assertTitleIndexMatchesRows(db: AppDatabase): void {
    db.run(sql`INSERT INTO content_title_fts(content_title_fts, rank)
        VALUES ('integrity-check', 1)`);
}

/** Provider IDs of the source's rows whose title holds the text. */
export function titleMatches(
    db: AppDatabase,
    playlistId: string,
    text: string
): number[] {
    return db
        .all<{ item: number }>(
            sql`
        SELECT c.xtream_id AS item FROM content_title_fts
        INNER JOIN content c ON c.id = content_title_fts.rowid
        INNER JOIN categories owner ON owner.id = c.category_id
        WHERE content_title_fts MATCH ${`"${text}"`}
            AND owner.playlist_id = ${playlistId}
        ORDER BY c.xtream_id`
        )
        .map(({ item }) => item);
}
