import { sql } from 'drizzle-orm';
import {
    CatalogTitleMatch,
    normalizeTitleKeys,
    type StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { buildLikePatterns } from './content-search.util';

/**
 * Title matching against the local copies of Stalker catalogs: the Stalker
 * side of `DB_MATCH_TITLES`.
 *
 * The copy has no full-text index. One request therefore reads, in one pass
 * over the copies, the rows that contain the longest words of any requested
 * title, and confirms them here by the rules the Xtream matcher uses:
 * the normalized query equals the row's normalized title, or its
 * year-stripped form (the stripped year is returned for the caller's year
 * check). A row is compared under both of its names, the portal's title
 * and its original title (`o_name`).
 *
 * Only finished copies answer, as with search. Hidden categories are left
 * out here; the parental lock is the renderer's to apply.
 */

const MAX_TITLES_PER_REQUEST = 200;
/** Rows read per requested title before they are confirmed. */
const CANDIDATE_LIMIT = 200;
const FILTER_WORDS = 3;

const MATCHED_TEXT = sql`(i.title || char(10) || COALESCE(json_extract(i.payload, '$.o_name'), ''))`;

interface CandidateRow {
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

/**
 * The words the rows are read by: the longest ones of the title, as
 * written. All of them have to occur, which keeps a common word from
 * filling the candidates; only a few are asked for, because the matcher's
 * normalization may drop or rewrite the others.
 */
function filterWords(title: string): string[] {
    return title
        .normalize('NFC')
        .split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter(Boolean)
        .sort((left, right) => right.length - left.length)
        .slice(0, FILTER_WORDS);
}

function parseObject(value: string | null): Record<string, unknown> | null {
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

function isHidden(row: CandidateRow): boolean {
    const hidden = parseObject(row.hidden)?.[row.type];
    return (
        row.category_id !== null &&
        Array.isArray(hidden) &&
        hidden.map(String).includes(row.category_id)
    );
}

const isSeriesFlag = (value: unknown): boolean =>
    value === true || value === 1 || value === '1';

/** `null` when neither tier matches; the stripped year otherwise. */
function matchTier(
    wanted: string,
    name: unknown
): { trailingYear: number | null } | null {
    if (typeof name !== 'string' || name === '') return null;
    const keys = normalizeTitleKeys(name);
    if (keys.exact === wanted) return { trailingYear: null };
    return keys.base !== keys.exact && keys.base === wanted
        ? { trailingYear: keys.trailingYear }
        : null;
}

function toMatch(
    row: CandidateRow,
    item: Record<string, unknown>,
    wanted: Wanted
): CatalogTitleMatch | null {
    const tier =
        matchTier(wanted.key, item['name']) ??
        matchTier(wanted.key, item['o_name']);
    if (!tier) return null;
    return {
        queryTitle: wanted.queryTitle,
        playlistId: row.playlist_id,
        playlistName: row.playlist_name,
        categoryId: 0,
        xtreamId: 0,
        type:
            row.type === 'series' || isSeriesFlag(item['is_series'])
                ? 'series'
                : 'movie',
        trailingYear: tier.trailingYear,
        stalker: {
            section: row.type,
            providerId: row.provider_id,
            categoryId: row.category_id,
            item,
        },
    };
}

/** Rows that contain every filter word of at least one wanted title. */
async function readCandidates(
    db: AppDatabase,
    wanted: readonly Wanted[]
): Promise<CandidateRow[]> {
    const filter = sql.join(
        wanted.map(
            ({ words }) =>
                sql`(${sql.join(
                    words.map(
                        (word) =>
                            sql`(${sql.join(
                                buildLikePatterns(word).map(
                                    (pattern) =>
                                        sql`${MATCHED_TEXT} LIKE ${pattern} ESCAPE '\\'`
                                ),
                                sql` OR `
                            )})`
                    ),
                    sql` AND `
                )})`
        ),
        sql` OR `
    );
    try {
        return (await db.all(sql`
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
            INNER JOIN stalker_catalog_state AS s
                ON s.playlist_id = i.playlist_id
                AND s.type = i.type
                AND s.completed_at IS NOT NULL
            INNER JOIN playlists AS p ON p.id = i.playlist_id
            WHERE ${filter}
            ORDER BY i.playlist_id, i.type, i.provider_id
            LIMIT ${CANDIDATE_LIMIT * wanted.length}
        `)) as CandidateRow[];
    } catch {
        // A stored payload that is not JSON: no answer rather than a failed
        // request, as the Xtream matcher does for a query it cannot run.
        return [];
    }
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

    const rows = (await readCandidates(db, wanted))
        .filter((row) => !isHidden(row))
        .map((row) => ({ row, item: parseObject(row.payload) }));
    // Title by title, so the answer keeps the order of the request.
    const matches: CatalogTitleMatch[] = [];
    for (const entry of wanted) {
        for (const { row, item } of rows) {
            const match = item && toMatch(row, item, entry);
            if (match) matches.push(match);
        }
    }
    return matches;
}
