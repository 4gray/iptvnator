import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';

/**
 * Temporary rollback kill switch: set
 * `localStorage['dashboard:recommendation-match-cache'] = 'off'` to match the
 * "Because you watched" titles against the catalogs on every load, as before.
 * Scheduled for removal within two releases.
 */
export const RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY =
    'dashboard:recommendation-match-cache';

/**
 * A refreshed source keeps its id, so nothing in the key notices its new
 * titles: this is the longest a card for one of them can be late.
 */
export const RECOMMENDATION_MATCH_CACHE_TTL_MS = 10 * 60_000;

function isRecommendationMatchCacheEnabled(): boolean {
    try {
        return (
            globalThis.localStorage?.getItem(
                RECOMMENDATION_MATCH_CACHE_KILL_SWITCH_KEY
            ) !== 'off'
        );
    } catch {
        return true;
    }
}

/**
 * The last catalog answer for the "Because you watched" titles. A rail that
 * may not latch (a seed without a TMDB match, too few cards) loads again on
 * every dashboard visit and mostly asks for the very same titles, a ranked
 * search per title on the one database worker.
 */
export class RecommendationMatchCache {
    private entry: {
        readonly key: string;
        readonly storedAt: number;
        readonly matches: readonly CatalogTitleMatch[];
    } | null = null;

    /**
     * @param currentInputs everything the answer depends on. Read again after
     *   the request: an answer whose inputs changed meanwhile is not kept.
     */
    async read(
        currentInputs: () => readonly unknown[],
        request: () => Promise<readonly CatalogTitleMatch[]>
    ): Promise<readonly CatalogTitleMatch[]> {
        if (!isRecommendationMatchCacheEnabled()) {
            this.entry = null;
            return request();
        }
        const key = JSON.stringify(currentInputs());
        if (this.entry?.key === key && isFresh(this.entry.storedAt)) {
            return this.entry.matches;
        }
        this.entry = null;
        const matches = await request();
        // `matchTitles` answers a failure with an empty list as well.
        if (matches.length > 0 && JSON.stringify(currentInputs()) === key) {
            this.entry = { key, storedAt: Date.now(), matches };
        }
        return matches;
    }
}

function isFresh(storedAt: number): boolean {
    const age = Date.now() - storedAt;
    // A clock set back must not extend the entry.
    return age >= 0 && age < RECOMMENDATION_MATCH_CACHE_TTL_MS;
}
