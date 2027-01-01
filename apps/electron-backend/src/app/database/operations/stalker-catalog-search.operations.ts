import { sql, type SQL } from 'drizzle-orm';
import {
    STALKER_CATALOG_FIRST_SEEN_FIELD,
    STALKER_CATALOG_NEW_CATEGORY_ID,
    STALKER_CATALOG_TYPES,
    stalkerCatalogNewSince,
    type StalkerCatalogGenreQuery,
    type StalkerCatalogGenreText,
    type StalkerCatalogListing,
    type StalkerCatalogSearchPage,
    type StalkerCatalogSearchQuery,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { buildLikePatterns } from './content-search.util';

/**
 * Search over the local copy of a Stalker catalog. Raw SQL like the rest of
 * the copy (`stalker-catalog.operations.ts`).
 *
 * A copy answers only once a full pass has ended: before that it holds the
 * first pages of the catalog and would hide every title after them. During a
 * later refresh the rows of the previous pass are still there, so the copy
 * keeps answering.
 */

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 500;
/** A longer term is a paste accident, not a title. */
const MAX_TERM_LENGTH = 200;
const MAX_WORDS = 8;

/**
 * What a word is looked for in: the stored title and, like the portal's own
 * search, the original title (`o_name`), which only the payload keeps.
 */
const SEARCHED_TEXT = sql`(title || char(10) || COALESCE(json_extract(payload, '$.o_name'), ''))`;

const boundedInt = (value: unknown, fallback: number, max: number): number =>
    Number.isSafeInteger(value) && (value as number) > 0
        ? Math.min(value as number, max)
        : fallback;

/**
 * Every word has to occur in the title or the original title, in any
 * letter case. Punctuation
 * separates words like a space does: `buildLikePatterns` would otherwise
 * offer the parts of "Star-Walk" as alternatives and match either of them.
 */
function titleCondition(term: string): SQL | null {
    const words = term
        // Composed first, and marks kept: a pasted "e" + combining accent
        // must stay one letter, not lose its accent at the split.
        .normalize('NFC')
        .split(/[^\p{L}\p{N}\p{M}]+/u)
        .filter(Boolean)
        .slice(0, MAX_WORDS);
    if (words.length === 0) {
        return null;
    }
    return sql.join(
        words.map(
            (word) =>
                sql`(${sql.join(
                    buildLikePatterns(word).map(
                        (pattern) =>
                            sql`${SEARCHED_TEXT} LIKE ${pattern} ESCAPE '\\'`
                    ),
                    sql` OR `
                )})`
        ),
        sql` AND `
    );
}

function parsePayload(payload: string): unknown {
    try {
        return JSON.parse(payload);
    } catch {
        return null;
    }
}

const DEFAULT_ORDER = sql`added DESC, title, provider_id`;

const isNewListing = (listing: StalkerCatalogListing | undefined) =>
    listing?.categoryId === STALKER_CATALOG_NEW_CATEGORY_ID;

/** The portal's genre text of a row; only the payload keeps it. */
const GENRE_TEXT = sql`COALESCE(json_extract(payload, '$.genres_str'), '')`;

const texts = (value: unknown): string[] =>
    (Array.isArray(value) ? value : []).filter(
        (entry): entry is string => typeof entry === 'string'
    );

function outsideCategories(listing: StalkerCatalogListing): SQL {
    const excluded = texts(listing.excludeCategoryIds);
    return excluded.length > 0
        ? sql`COALESCE(category_id, '') NOT IN (${sql.join(
              excluded.map((id) => sql`${id}`),
              sql`, `
          )})`
        : sql`1`;
}

/** The titles of the chosen genre; one bound value however many texts. */
function genreFilter(listing: StalkerCatalogListing): SQL {
    return Array.isArray(listing.genreTexts)
        ? sql`${GENRE_TEXT} IN (SELECT value FROM json_each(${JSON.stringify(
              texts(listing.genreTexts)
          )})) AND ${outsideCategories(listing)}`
        : sql`1`;
}

/** The new titles outside the left-out categories, latest first met first. */
function newTitlesScope(listing: StalkerCatalogListing): {
    filter: SQL;
    order: SQL;
} {
    return {
        filter: sql`first_seen >= ${stalkerCatalogNewSince()} AND ${outsideCategories(listing)}`,
        order: sql`first_seen DESC, ${DEFAULT_ORDER}`,
    };
}

/**
 * A category page: the rows of one category (`*` is all of them), by date
 * added or by title. `undefined` for a listing this copy cannot answer.
 */
function listingScope(
    listing: StalkerCatalogListing
): { filter: SQL; order: SQL } | undefined {
    if (isNewListing(listing)) return newTitlesScope(listing);
    const { categoryId, sortBy } = listing ?? {};
    if (
        typeof categoryId !== 'string' ||
        categoryId === '' ||
        (sortBy !== 'added' && sortBy !== 'name')
    ) {
        return undefined;
    }
    return {
        filter: categoryId === '*' ? sql`1` : sql`category_id = ${categoryId}`,
        order:
            sortBy === 'name'
                ? sql`title COLLATE NOCASE, provider_id`
                : DEFAULT_ORDER,
    };
}

async function hasFinishedCopy(
    db: AppDatabase,
    playlistId: string,
    type: StalkerCatalogSearchQuery['type']
): Promise<boolean> {
    const [state] = (await db.all(sql`
        SELECT completed_at FROM stalker_catalog_state
        WHERE playlist_id = ${playlistId} AND type = ${type}
    `)) as Array<{ completed_at: string | null }>;
    return !!state?.completed_at;
}

async function hasRows(db: AppDatabase, scope: SQL): Promise<boolean> {
    const rows = await db.all(
        sql`SELECT 1 FROM stalker_catalog_items WHERE ${scope} LIMIT 1`
    );
    return rows.length > 0;
}

async function readPage(
    db: AppDatabase,
    scope: SQL,
    order: SQL,
    query: StalkerCatalogSearchQuery,
    withFirstSeen: boolean
): Promise<StalkerCatalogSearchPage> {
    const pageSize = boundedInt(
        query.pageSize,
        DEFAULT_PAGE_SIZE,
        MAX_PAGE_SIZE
    );
    const page = boundedInt(query.page, 1, Number.MAX_SAFE_INTEGER);
    const [count] = (await db.all(
        sql`SELECT COUNT(*) AS total FROM stalker_catalog_items WHERE ${scope}`
    )) as Array<{ total: number }>;
    const rows = (await db.all(sql`
        SELECT payload, first_seen FROM stalker_catalog_items
        WHERE ${scope}
        ORDER BY ${order}
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `)) as Array<{ payload: string; first_seen: string | null }>;
    return {
        items: rows
            .map((row) => {
                const item = parsePayload(row.payload);
                return withFirstSeen && item && typeof item === 'object'
                    ? {
                          ...item,
                          [STALKER_CATALOG_FIRST_SEEN_FIELD]: row.first_seen,
                      }
                    : item;
            })
            .filter((item) => item !== null),
        total: count?.total ?? 0,
    };
}

const isReadableRequest = (
    playlistId: string,
    query: Pick<StalkerCatalogSearchQuery, 'type' | 'term'>
): boolean =>
    typeof playlistId === 'string' &&
    playlistId !== '' &&
    STALKER_CATALOG_TYPES.includes(query?.type) &&
    typeof query.term === 'string';

/**
 * A portal that sends no dates lists "by date added" in an order of its
 * own, which the copy does not keep: the portal answers that listing.
 */
async function lacksDates(
    db: AppDatabase,
    source: SQL,
    query: Pick<StalkerCatalogSearchQuery, 'listing'>
): Promise<boolean> {
    return (
        query.listing?.sortBy === 'added' &&
        !(await hasRows(
            db,
            sql`${source} AND added IS NOT NULL AND added != ''`
        ))
    );
}

/** What a request reads, or `null` when the portal has to answer it. */
interface AnswerableList {
    /** The source and section, without the category. */
    source: SQL;
    listing: { filter: SQL; order: SQL } | null;
    term: SQL | null;
}

async function answerableList(
    db: AppDatabase,
    playlistId: string,
    query: Pick<StalkerCatalogSearchQuery, 'type' | 'term' | 'listing'>
): Promise<AnswerableList | null> {
    if (
        !isReadableRequest(playlistId, query) ||
        !(await hasFinishedCopy(db, playlistId, query.type))
    ) {
        return null;
    }
    const listing = query.listing ? listingScope(query.listing) : null;
    if (listing === undefined) {
        return null;
    }
    const source = sql`playlist_id = ${playlistId} AND type = ${query.type}`;
    if (!isNewListing(query.listing) && (await lacksDates(db, source, query))) {
        return null;
    }
    const term = titleCondition(query.term.trim().slice(0, MAX_TERM_LENGTH));
    return { source, listing, term };
}

/** `null`: this content type has no finished copy, ask the portal. */
export async function searchStalkerCatalog(
    db: AppDatabase,
    playlistId: string,
    query: StalkerCatalogSearchQuery
): Promise<StalkerCatalogSearchPage | null> {
    const list = await answerableList(db, playlistId, query);
    if (!list) {
        return null;
    }
    const { source, listing, term } = list;
    if (!term && !listing) {
        return { items: [], total: 0 };
    }
    const genre = query.listing ? genreFilter(query.listing) : sql`1`;
    const newTitles = isNewListing(query.listing);
    const result = await readPage(
        db,
        sql`${source} AND ${listing?.filter ?? sql`1`} AND ${term ?? sql`1`} AND ${genre}`,
        listing?.order ?? DEFAULT_ORDER,
        query,
        newTitles
    );
    // A category the copy knows nothing of is more likely a portal whose
    // rows carry another category id than an empty category: let the portal
    // answer, with or without a search phrase. A known category in which
    // nothing matches the phrase stays a real, empty answer.
    if (
        listing &&
        !newTitles &&
        result.total === 0 &&
        query.listing?.categoryId !== '*' &&
        !(await hasRows(db, sql`${source} AND ${listing.filter}`))
    ) {
        return null;
    }
    return result;
}

/**
 * The distinct genre texts of a list with their title counts, for the genre
 * bar. A portal repeats some hundred texts over its whole catalog, so the
 * window gets those instead of the rows. `null` for a list the portal has to
 * answer; titles without a genre text are left out.
 */
export async function getStalkerCatalogGenres(
    db: AppDatabase,
    playlistId: string,
    query: StalkerCatalogGenreQuery
): Promise<StalkerCatalogGenreText[] | null> {
    const list = query?.listing
        ? await answerableList(db, playlistId, query)
        : null;
    if (!list?.listing) {
        return null;
    }
    const rows = (await db.all(sql`
        SELECT ${GENRE_TEXT} AS text, COUNT(*) AS titles
        FROM stalker_catalog_items
        WHERE ${list.source} AND ${list.listing.filter}
            AND ${list.term ?? sql`1`}
            AND ${outsideCategories(query.listing)}
        GROUP BY 1
    `)) as Array<{ text: unknown; titles: number }>;
    return rows
        .filter((row) => typeof row.text === 'string' && row.text !== '')
        .map((row) => [row.text as string, row.titles]);
}
