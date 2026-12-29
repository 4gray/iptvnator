import type BetterSqlite3 from 'better-sqlite3';
import {
    type LibraryCard,
    type LibraryFilter,
    type LibraryPage,
    type LibrarySort,
} from '@iptvnator/shared/interfaces';
import { countLibraryTitles } from './library-index.facets';
import {
    isLibraryFiltered,
    LIBRARY_QUALITIES,
    libraryPredicate,
    type LibraryCopyColumns,
    type Predicate,
    STALKER_ITEM_JOIN,
    libraryVisibilityState,
} from './library-index.predicate';
import {
    libraryIndexExists,
    libraryIndexGeneration,
} from './library-index.schema';

/**
 * Reads of the Library index. A card is one title; among the copies a
 * filter lets through, the one that comes first in the chosen order places
 * the card, and every later copy is skipped by the `NOT EXISTS` below. That
 * keeps a page a plain keyset walk: no grouping, no second table.
 *
 * "New" orders a title by its OLDEST copy, so a provider that re-dates its
 * catalog, or a second source that adds a known film, does not push it to
 * the top again.
 *
 * Hidden categories and, while the parental lock is on, locked ones are left
 * out of every read here, counts included.
 */
const MAX_PAGE = 200;
const SPARSE_FILTER_TITLES = 5_000;
/** A card sums up this many copies at most; no real title has more. */
const MAX_COPIES_READ = 500;
/** The artwork fields portals use, first one filled in. */
const STALKER_POSTER = `CASE WHEN json_valid(si.payload) THEN coalesce(
    nullif(trim(si.payload ->> 'cover'), ''),
    nullif(trim(si.payload ->> 'screenshot_uri'), ''),
    nullif(trim(si.payload ->> 'logo'), '')) END`;

interface SortPlan {
    /** Columns of the order, first to last. */
    readonly columns: readonly string[];
    readonly descending: boolean;
    readonly index: string;
}

const SORTS: Record<LibrarySort, SortPlan> = {
    new: {
        columns: ['added', 'id'],
        descending: true,
        index: 'ix_library_new',
    },
    title: {
        columns: ['title COLLATE NOCASE', 'id'],
        descending: false,
        index: 'ix_library_title',
    },
    year: {
        columns: ['year', 'added', 'id'],
        descending: true,
        index: 'ix_library_year',
    },
    rating: {
        columns: ['rating', 'id'],
        descending: true,
        index: 'ix_library_rating',
    },
};

function rowValue(alias: string, columns: readonly string[]): string {
    return `(${columns.map((column) => `${alias}.${column}`).join(', ')})`;
}

function decodeCursor(cursor: string | null | undefined, size: number) {
    if (!cursor) return null;
    try {
        const values = JSON.parse(cursor) as unknown;
        return Array.isArray(values) && values.length === size ? values : null;
    } catch {
        return null;
    }
}

interface PlacedRow {
    readonly id: number;
    readonly key: number;
    readonly kind: number;
    readonly title: string;
    readonly year: number;
    readonly added: number;
    readonly rating: number;
    readonly xtreamId: number;
    readonly playlistId: string;
}

export function getLibraryPage(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter,
    sort: LibrarySort,
    limit: number,
    cursor?: string | null
): LibraryPage {
    const size = Math.trunc(Number(limit));
    if (!libraryIndexExists(sqlite) || !(size >= 1 && size <= MAX_PAGE)) {
        return { items: [], cursor: null };
    }
    const plan = SORTS[sort] ?? SORTS.new;
    const where = libraryPredicate(sqlite, filter);
    // A filter that matches little is collected from the covering index and
    // ordered here: along the order's own index every row would have to be
    // fetched to be tested.
    if (
        sort !== 'new' &&
        isLibraryFiltered(filter) &&
        countLibraryTitles(sqlite, filter) <= SPARSE_FILTER_TITLES
    ) {
        return sparsePage(sqlite, filter, sort, where, size, cursor);
    }
    const before = plan.descending ? '>' : '<';
    const after = plan.descending ? '<' : '>';
    const direction = plan.descending ? 'DESC' : 'ASC';
    const position = decodeCursor(cursor, plan.columns.length);
    // "New" places a title by its oldest copy, the other orders by the
    // copy that comes first in the order itself.
    const earlier = sort === 'new' ? '<' : before;

    const order = (alias: string) =>
        plan.columns
            .map((column) => `${alias}.${column} ${direction}`)
            .join(', ');
    // The inner walk reads only what its index holds; the rows of the page
    // are fetched once it is known which they are.
    const rows = sqlite
        .prepare(
            `SELECT r.id, r.key, r.kind, r.title, r.year, r.added, r.rating,
                    r.xtream_id AS xtreamId,
                    (SELECT s.playlist_id FROM library_sources s
                     WHERE s.no = r.src) AS playlistId
             FROM (SELECT i.id AS id
                   FROM library_items i INDEXED BY ${plan.index}
                   WHERE ${where.sql('i')}
                     ${position ? `AND ${rowValue('i', plan.columns)} ${after} (${plan.columns.map(() => '?').join(', ')})` : ''}
                     AND NOT EXISTS (
                         SELECT 1 FROM library_items j INDEXED BY ix_library_key
                         WHERE j.key = i.key AND ${where.sql('j')}
                           AND ${rowValue('j', plan.columns)} ${earlier} ${rowValue('i', plan.columns)})
                   ORDER BY ${order('i')}
                   LIMIT ?) page
             JOIN library_items r ON r.id = page.id
             ORDER BY ${order('r')}`
        )
        .all(
            ...where.params,
            ...(position ?? []),
            ...where.params,
            size
        ) as PlacedRow[];

    const items = rows.map((row) => toCard(sqlite, row, where));
    const last = rows[rows.length - 1];
    return {
        items,
        cursor:
            rows.length < size || !last
                ? null
                : JSON.stringify(cursorOf(sort, last)),
    };
}

/** The last sparse result, kept while the viewer pages through it. */
let sparse: {
    readonly id: string;
    readonly rows: readonly PlacedRow[];
} | null = null;

function sparsePage(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter,
    sort: LibrarySort,
    where: Predicate,
    size: number,
    cursor?: string | null
): LibraryPage {
    const id = JSON.stringify([
        libraryIndexGeneration(),
        libraryVisibilityState(sqlite),
        sort,
        filter,
    ]);
    if (sparse?.id !== id) {
        const copies = sqlite
            .prepare(
                `SELECT r.id, r.key, r.kind, r.title, r.year, r.added, r.rating,
                        r.xtream_id AS xtreamId,
                        (SELECT s.playlist_id FROM library_sources s
                         WHERE s.no = r.src) AS playlistId
                 FROM library_items r
                 WHERE r.id IN (SELECT i.id
                                FROM library_items i INDEXED BY ix_library_new
                                WHERE ${where.sql('i')})`
            )
            .all(...where.params) as PlacedRow[];
        const order = sparseOrder(sort);
        const placed = new Map<number, PlacedRow>();
        for (const copy of copies) {
            const first = placed.get(copy.key);
            if (!first || order(copy, first) < 0) placed.set(copy.key, copy);
        }
        sparse = { id, rows: [...placed.values()].sort(order) };
    }
    const offset = Number(decodeCursor(cursor, 1)?.[0]) || 0;
    const rows = sparse.rows.slice(offset, offset + size);
    return {
        items: rows.map((row) => toCard(sqlite, row, where)),
        cursor:
            offset + size < sparse.rows.length
                ? JSON.stringify([offset + size])
                : null,
    };
}

function sparseOrder(
    sort: LibrarySort
): (a: PlacedRow, b: PlacedRow) => number {
    const title = new Intl.Collator('en', { sensitivity: 'base' });
    switch (sort) {
        case 'title':
            return (a, b) => title.compare(a.title, b.title) || a.id - b.id;
        case 'year':
            return (a, b) =>
                b.year - a.year || b.added - a.added || b.id - a.id;
        default:
            return (a, b) => b.rating - a.rating || b.id - a.id;
    }
}

function cursorOf(sort: LibrarySort, row: PlacedRow): unknown[] {
    switch (sort) {
        case 'title':
            return [row.title, row.id];
        case 'year':
            return [row.year, row.added, row.id];
        case 'rating':
            return [row.rating, row.id];
        default:
            return [row.added, row.id];
    }
}

function toCard(
    sqlite: BetterSqlite3.Database,
    row: PlacedRow,
    where: Predicate
): LibraryCard {
    const copies = (
        sqlite
            .prepare(
                `SELECT j.lang, j.sub, j.quality, j.src, j.rating, j.genres,
                        j.year, j.category_id AS categoryId,
                        coalesce(c.poster_url, ${STALKER_POSTER}) AS poster,
                        CASE WHEN si.payload IS NOT NULL
                             THEN s.playlist_id END AS posterPlaylistId
                 FROM library_items j INDEXED BY ix_library_key
                 LEFT JOIN content c ON c.id = j.content_id
                 ${STALKER_ITEM_JOIN.split('$').join('j')}
                 WHERE j.key = ? LIMIT ${MAX_COPIES_READ}`
            )
            .all(row.key) as (LibraryCopyColumns & {
            rating: number;
            poster: string | null;
            posterPlaylistId: string | null;
        })[]
    ).filter(where.matches);
    const languages = new Map<string, number>();
    const sources = new Set<number>();
    let quality = 0;
    let rating = row.rating;
    let poster: string | null = null;
    let posterPlaylistId: string | null = null;
    for (const copy of copies) {
        for (const language of [copy.lang, copy.sub]) {
            if (language) {
                languages.set(language, (languages.get(language) ?? 0) + 1);
            }
        }
        sources.add(copy.src);
        quality = Math.max(quality, copy.quality);
        rating = Math.max(rating, copy.rating);
        if (!poster && copy.poster) {
            poster = copy.poster;
            posterPlaylistId = copy.posterPlaylistId;
        }
    }
    return {
        key: String(row.key),
        kind: row.kind === 1 ? 'series' : 'movie',
        title: row.title,
        year: row.year || Math.max(0, ...copies.map((c) => c.year)) || null,
        posterUrl: poster,
        ...(posterPlaylistId ? { posterPlaylistId } : {}),
        rating: rating || null,
        languages: [...languages.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([language]) => language),
        quality: LIBRARY_QUALITIES[quality] ?? null,
        copies: copies.length,
        sources: sources.size,
        playlistId: row.playlistId,
        xtreamId: row.xtreamId,
    };
}
