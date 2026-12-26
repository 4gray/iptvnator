import { sql, type SQL } from 'drizzle-orm';

/** Kill switch, remove after 0.28: `=1` restores the `rank, c.title` order. */
function isFtsRankedSearchPoolEnabled(): boolean {
    return process.env['IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL'] !== '1';
}

/**
 * Order of the global-search candidate pool. FTS5 serves a lone `rank` order
 * itself, so SQLite joins and filters only as many matches as the candidate
 * limit needs; a second term makes it join and sort every match. The pool
 * keeps the same relevance cut. Rows that tie on rank at the cut are no
 * longer picked by title, and `globalSearch` sets the final order anyway.
 */
export function globalSearchCandidateOrderSql(): SQL {
    return isFtsRankedSearchPoolEnabled() ? sql`rank` : sql`rank, c.title`;
}
