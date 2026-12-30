import type BetterSqlite3 from 'better-sqlite3';
import type {
    LibraryCopy,
    LibraryFacetCount,
    LibraryFacets,
    LibraryFilter,
    StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import { CATALOG_GENRE_KEYS } from '@iptvnator/shared/interfaces/catalog-genres';
import {
    LIBRARY_QUALITIES,
    libraryPredicate,
    libraryVisibilityState,
    STALKER_ITEM_JOIN,
} from './library-index.predicate';
import {
    libraryIndexExists,
    libraryIndexGeneration,
} from './library-index.schema';

/**
 * Counts over the Library index. Each walks the covering index once and
 * counts distinct titles, which takes a moment on a catalog of millions, so
 * an answer is kept until the index, the lock or the question changes.
 */
const MAX_KEPT = 64;
const kept = new Map<string, unknown>();
let keptFor = '';

function remember<T>(
    sqlite: BetterSqlite3.Database,
    question: unknown,
    answer: () => T
): T {
    const state = `${libraryIndexGeneration()}:${libraryVisibilityState(sqlite)}`;
    if (state !== keptFor) {
        kept.clear();
        keptFor = state;
    }
    const id = JSON.stringify(question);
    if (!kept.has(id)) {
        if (kept.size >= MAX_KEPT) kept.clear();
        kept.set(id, answer());
    }
    return kept.get(id) as T;
}

export function countLibraryTitles(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter
): number {
    if (!libraryIndexExists(sqlite)) return 0;
    return remember(sqlite, ['count', filter], () => {
        const where = libraryPredicate(sqlite, filter);
        const row = sqlite
            .prepare(
                `SELECT count(DISTINCT i.key) AS n
                 FROM library_items i INDEXED BY ix_library_new
                 WHERE ${where.sql('i')}`
            )
            .get(...where.params) as { n: number };
        return row.n;
    });
}

/** Counts of the scope; a title counts once per value one of its copies has. */
export function getLibraryFacets(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter
): LibraryFacets {
    if (!libraryIndexExists(sqlite)) {
        return {
            total: 0,
            copies: 0,
            languages: [],
            notStated: 0,
            qualities: [],
            genres: [],
        };
    }
    return remember(
        sqlite,
        [
            'facets',
            filter.kind,
            filter.excludedPlaylistIds ?? [],
            filter.lockedStalkerCategories ?? [],
        ],
        () => readLibraryFacets(sqlite, filter)
    );
}

function readLibraryFacets(
    sqlite: BetterSqlite3.Database,
    filter: LibraryFilter
): LibraryFacets {
    const scope = libraryPredicate(sqlite, filter, true);
    const from = `FROM library_items i INDEXED BY ix_library_new WHERE ${scope.sql('i')}`;
    const totals = sqlite
        .prepare(
            `SELECT count(DISTINCT i.key) AS total, count(*) AS copies ${from}`
        )
        .get(...scope.params) as { total: number; copies: number };
    const languages = sqlite
        .prepare(
            `SELECT l AS key, count(DISTINCT k) AS count FROM (
                 SELECT i.lang AS l, i.key AS k ${from} AND i.lang IS NOT NULL
                 UNION ALL
                 SELECT i.sub, i.key ${from} AND i.sub IS NOT NULL)
             GROUP BY l ORDER BY count DESC, l`
        )
        .all(...scope.params, ...scope.params) as LibraryFacetCount[];
    const stated = sqlite
        .prepare(
            `SELECT count(DISTINCT i.key) AS n ${from}
             AND (i.lang IS NOT NULL OR i.sub IS NOT NULL)`
        )
        .get(...scope.params) as { n: number };
    const qualities = sqlite
        .prepare(
            `SELECT i.quality AS rank, count(DISTINCT i.key) AS count ${from}
             AND i.quality > 0 GROUP BY i.quality ORDER BY i.quality DESC`
        )
        .all(...scope.params) as { rank: number; count: number }[];
    withGenreUnion(sqlite);
    const genreSums = CATALOG_GENRE_KEYS.map(
        (_, bit) => `sum((g & ${1 << bit}) != 0) AS g${bit}`
    ).join(', ');
    const genres = sqlite
        .prepare(
            `SELECT ${genreSums} FROM (
                 SELECT library_bit_or(i.genres) AS g ${from} AND i.genres != 0 GROUP BY i.key)`
        )
        .get(...scope.params) as Record<string, number | null>;
    return {
        total: totals.total,
        copies: totals.copies,
        languages,
        notStated: totals.total - stated.n,
        qualities: qualities.map((row) => ({
            key: LIBRARY_QUALITIES[row.rank] ?? '',
            count: row.count,
        })),
        genres: CATALOG_GENRE_KEYS.map((key, bit) => ({
            key,
            count: genres[`g${bit}`] ?? 0,
        }))
            .filter((genre) => genre.count > 0)
            .sort((a, b) => b.count - a.count),
    };
}

/** The copies of one title inside the scope, for the page that opens it. */
export function getLibraryCopies(
    sqlite: BetterSqlite3.Database,
    key: string,
    filter: LibraryFilter
): LibraryCopy[] {
    const id = Number(key);
    if (!libraryIndexExists(sqlite) || !Number.isSafeInteger(id)) return [];
    const scope = libraryPredicate(sqlite, filter, true);
    const rows = sqlite
        .prepare(
            `SELECT s.playlist_id AS playlistId, p.name AS playlistName,
                    i.xtream_id AS xtreamId,
                    coalesce(cat.xtream_id, 0) AS categoryId,
                    coalesce(c.title, si.title, i.title) AS rawTitle,
                    lc.type AS section, lc.category_id AS stalkerCategoryId,
                    i.provider_id AS providerId,
                    i.lang AS language, i.sub AS subtitles, i.quality AS rank
             FROM library_items i INDEXED BY ix_library_key
             ${STALKER_ITEM_JOIN.split('$').join('i')}
             JOIN playlists p ON p.id = s.playlist_id
             LEFT JOIN categories cat ON cat.id = i.category_id
             LEFT JOIN content c ON c.id = i.content_id
             WHERE i.key = ? AND ${scope.sql('i')}
             ORDER BY i.quality DESC, i.added DESC LIMIT 500`
        )
        .all(id, ...scope.params) as (Omit<
        LibraryCopy,
        'quality' | 'stalker'
    > & {
        rank: number;
        section: StalkerCatalogType | null;
        stalkerCategoryId: string | null;
        providerId: string | null;
    })[];
    return rows.map(
        ({ rank, section, stalkerCategoryId, providerId, ...copy }) => ({
            ...copy,
            quality: LIBRARY_QUALITIES[rank] ?? null,
            ...(section && providerId
                ? {
                      stalker: {
                          section,
                          providerId,
                          categoryId: stalkerCategoryId || null,
                      },
                  }
                : {}),
        })
    );
}

const unions = new WeakSet<BetterSqlite3.Database>();

/** SQLite has no bitwise OR over a group: copies can name different genres. */
function withGenreUnion(sqlite: BetterSqlite3.Database): void {
    if (unions.has(sqlite)) return;
    sqlite.aggregate('library_bit_or', {
        start: 0,
        step: (all: number, genres: unknown) => all | Number(genres),
    });
    unions.add(sqlite);
}
