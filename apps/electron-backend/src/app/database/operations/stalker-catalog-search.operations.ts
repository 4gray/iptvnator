import { sql, type SQL } from 'drizzle-orm';
import {
    STALKER_CATALOG_TYPES,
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

/** `null`: this content type has no finished copy, ask the portal. */
export async function searchStalkerCatalog(
    db: AppDatabase,
    playlistId: string,
    query: StalkerCatalogSearchQuery
): Promise<StalkerCatalogSearchPage | null> {
    const type = query?.type;
    if (
        typeof playlistId !== 'string' ||
        playlistId === '' ||
        !STALKER_CATALOG_TYPES.includes(type) ||
        typeof query.term !== 'string'
    ) {
        return null;
    }
    const [state] = (await db.all(sql`
        SELECT completed_at FROM stalker_catalog_state
        WHERE playlist_id = ${playlistId} AND type = ${type}
    `)) as Array<{ completed_at: string | null }>;
    if (!state?.completed_at) {
        return null;
    }
    const matches = titleCondition(query.term.trim().slice(0, MAX_TERM_LENGTH));
    if (!matches) {
        return { items: [], total: 0 };
    }
    const pageSize = boundedInt(
        query.pageSize,
        DEFAULT_PAGE_SIZE,
        MAX_PAGE_SIZE
    );
    const page = boundedInt(query.page, 1, Number.MAX_SAFE_INTEGER);
    const scope = sql`playlist_id = ${playlistId} AND type = ${type} AND ${matches}`;
    const [count] = (await db.all(
        sql`SELECT COUNT(*) AS total FROM stalker_catalog_items WHERE ${scope}`
    )) as Array<{ total: number }>;
    const rows = (await db.all(sql`
        SELECT payload FROM stalker_catalog_items
        WHERE ${scope}
        ORDER BY added DESC, title, provider_id
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `)) as Array<{ payload: string }>;
    return {
        items: rows
            .map((row) => parsePayload(row.payload))
            .filter((item) => item !== null),
        total: count?.total ?? 0,
    };
}
