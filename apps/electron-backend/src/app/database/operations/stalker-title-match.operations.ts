import { sql } from 'drizzle-orm';
import {
    CatalogTitleMatch,
    isStalkerSeriesItem,
    normalizeTitleKeys,
    type StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { buildLikePatterns } from './content-search.util';
import { caseInsensitiveGlobPattern } from './title-token-glob';

/**
 * Title matching against the local copies of Stalker catalogs: the Stalker
 * side of `DB_MATCH_TITLES`.
 *
 * The copy has no full-text index. One request therefore reads, in one pass
 * over the copies, the two names of every row that contains the longest
 * words of any requested title (names only: a common word can bring many
 * rows), and confirms them here by the rules the Xtream matcher uses:
 * the normalized query equals the row's normalized title, or its
 * year-stripped form (the stripped year is returned for the caller's year
 * check). A row is compared under both of its names, the portal's title
 * and its original title (`o_name`).
 *
 * Only finished copies answer, as with search. Hidden categories are left
 * out here; the parental lock is the renderer's to apply.
 */

const MAX_TITLES_PER_REQUEST = 200;
/**
 * Candidate names read for one request. Far above what real titles bring;
 * it only bounds a request whose words occur in a large part of a catalog.
 */
const CANDIDATE_LIMIT = 20000;
/** Confirmed rows are read back in chunks of this many keys. */
const ROW_CHUNK = 200;
const FILTER_WORDS = 3;

const ORIGINAL_NAME = sql`COALESCE(json_extract(i.payload, '$.o_name'), '')`;
const MATCHED_TEXT = sql`(i.title || char(10) || ${ORIGINAL_NAME})`;

export interface CandidateName {
    playlist_id: string;
    type: StalkerCatalogType;
    provider_id: string;
    title: string;
    original: string;
}

export interface CatalogRow {
    playlist_id: string;
    playlist_name: string;
    hidden: string | null;
    type: StalkerCatalogType;
    provider_id: string;
    category_id: string | null;
    payload: string;
}

interface Wanted {
    queryTitle: string;
    key: string;
    /** What the rows are read by, see `filterWords`. */
    words: string[];
}

interface Confirmed {
    queryTitle: string;
    rowKey: string;
    trailingYear: number | null;
}

export const rowKeyOf = (row: {
    playlist_id: string;
    type: string;
    provider_id: string;
}): string => JSON.stringify([row.playlist_id, row.type, row.provider_id]);

/**
 * The words the rows are read by: the longest ones of the title, as
 * written. All of them have to occur, which keeps a common word from
 * bringing a whole catalog; only a few are asked for, because the matcher's
 * normalization may drop or rewrite the others.
 */
export function filterWords(title: string): string[] {
    return title
        .normalize('NFC')
        .split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter(Boolean)
        .sort((left, right) => right.length - left.length)
        .slice(0, FILTER_WORDS);
}

export function parseObject(
    value: string | null
): Record<string, unknown> | null {
    if (!value) return null;
    try {
        const parsed: unknown = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

export function isHidden(row: CatalogRow): boolean {
    const hidden = parseObject(row.hidden)?.[row.type];
    return (
        row.category_id !== null &&
        Array.isArray(hidden) &&
        hidden.map(String).includes(row.category_id)
    );
}

/** `null` when neither tier matches; the stripped year otherwise. */
function matchTier(
    wanted: string,
    name: string
): { trailingYear: number | null } | null {
    if (name === '') return null;
    const keys = normalizeTitleKeys(name);
    if (keys.exact === wanted) return { trailingYear: null };
    return keys.base !== keys.exact && keys.base === wanted
        ? { trailingYear: keys.trailingYear }
        : null;
}

/**
 * The tests one word of a row's names can pass, any of them being enough. A
 * plain letter finds only itself with LIKE, so "Cafe" reads "Café" through a
 * GLOB class where `anyAccent` asks for it.
 */
function wordTests(word: string, anyAccent: boolean) {
    const tests = buildLikePatterns(word).map(
        (pattern) => sql`${MATCHED_TEXT} LIKE ${pattern} ESCAPE '\\'`
    );
    const glob = anyAccent
        ? caseInsensitiveGlobPattern(
              word.normalize('NFD').replace(/\p{M}/gu, ''),
              { foldDiacritics: true }
          )
        : null;
    return glob ? [...tests, sql`${MATCHED_TEXT} GLOB ${glob}`] : tests;
}

/** The two names of every row that holds a wanted title's filter words. */
export async function readCandidateNames(
    db: AppDatabase,
    wanted: readonly Pick<Wanted, 'words'>[],
    { anyAccent = false } = {}
): Promise<CandidateName[]> {
    const filter = sql.join(
        wanted.map(
            ({ words }) =>
                sql`(${sql.join(
                    words.map(
                        (word) =>
                            sql`(${sql.join(wordTests(word, anyAccent), sql` OR `)})`
                    ),
                    sql` AND `
                )})`
        ),
        sql` OR `
    );
    return (await db.all(sql`
        SELECT
            i.playlist_id AS playlist_id,
            i.type AS type,
            i.provider_id AS provider_id,
            i.title AS title,
            ${ORIGINAL_NAME} AS original
        FROM stalker_catalog_items AS i
        INNER JOIN stalker_catalog_state AS s
            ON s.playlist_id = i.playlist_id
            AND s.type = i.type
            AND s.completed_at IS NOT NULL
        WHERE ${filter}
        ORDER BY i.playlist_id, i.type, i.provider_id
        LIMIT ${CANDIDATE_LIMIT}
    `)) as CandidateName[];
}

/** The confirmed rows in full, by their primary keys. */
export async function readRows(
    db: AppDatabase,
    rowKeys: readonly string[]
): Promise<Map<string, CatalogRow>> {
    const rows = new Map<string, CatalogRow>();
    for (let start = 0; start < rowKeys.length; start += ROW_CHUNK) {
        const keys = rowKeys
            .slice(start, start + ROW_CHUNK)
            .map((key) => JSON.parse(key) as [string, string, string]);
        const chunk = (await db.all(sql`
            SELECT
                i.playlist_id AS playlist_id,
                p.name AS playlist_name,
                CASE WHEN json_valid(p.payload)
                    THEN json_extract(p.payload, '$.hiddenStalkerCategories')
                END AS hidden,
                i.type AS type,
                i.provider_id AS provider_id,
                i.category_id AS category_id,
                i.payload AS payload
            FROM stalker_catalog_items AS i
            INNER JOIN playlists AS p ON p.id = i.playlist_id
            WHERE (i.playlist_id, i.type, i.provider_id) IN (VALUES ${sql.join(
                keys.map(
                    ([playlistId, type, providerId]) =>
                        sql`(${playlistId}, ${type}, ${providerId})`
                ),
                sql`, `
            )})
        `)) as CatalogRow[];
        for (const row of chunk) rows.set(rowKeyOf(row), row);
    }
    return rows;
}

function toMatch(
    row: CatalogRow,
    confirmed: Confirmed
): CatalogTitleMatch | null {
    const item = isHidden(row) ? null : parseObject(row.payload);
    if (!item) return null;
    return {
        queryTitle: confirmed.queryTitle,
        playlistId: row.playlist_id,
        playlistName: row.playlist_name,
        categoryId: 0,
        xtreamId: 0,
        // A show listed among the movies is a series to the caller, which
        // looks matches up by media type; `section` keeps where it opens.
        type:
            row.type === 'series' || isStalkerSeriesItem(item)
                ? 'series'
                : 'movie',
        trailingYear: confirmed.trailingYear,
        stalker: {
            section: row.type,
            providerId: row.provider_id,
            categoryId: row.category_id,
            item,
        },
    };
}

export async function matchStalkerTitles(
    db: AppDatabase,
    titles: string[]
): Promise<CatalogTitleMatch[]> {
    const wanted: Wanted[] = [];
    for (const queryTitle of new Set(titles ?? [])) {
        if (wanted.length >= MAX_TITLES_PER_REQUEST) break;
        if (typeof queryTitle !== 'string') continue;
        const key = normalizeTitleKeys(queryTitle).exact;
        const words = filterWords(queryTitle);
        if (key && words.length > 0) wanted.push({ queryTitle, key, words });
    }
    if (wanted.length === 0) return [];

    let confirmed: Confirmed[];
    let rows: Map<string, CatalogRow>;
    try {
        const names = await readCandidateNames(db, wanted);
        // Title by title, so the answer keeps the order of the request.
        confirmed = wanted.flatMap((entry) =>
            names.flatMap((name) => {
                const tier =
                    matchTier(entry.key, name.title) ??
                    matchTier(entry.key, name.original);
                return tier
                    ? [
                          {
                              queryTitle: entry.queryTitle,
                              rowKey: rowKeyOf(name),
                              trailingYear: tier.trailingYear,
                          },
                      ]
                    : [];
            })
        );
        rows = await readRows(db, [
            ...new Set(confirmed.map((entry) => entry.rowKey)),
        ]);
    } catch {
        // A stored payload that is not JSON: no answer rather than a failed
        // request, as the Xtream matcher does for a query it cannot run.
        return [];
    }

    const matches: CatalogTitleMatch[] = [];
    for (const entry of confirmed) {
        const row = rows.get(entry.rowKey);
        const match = row && toMatch(row, entry);
        if (match) matches.push(match);
    }
    return matches;
}
