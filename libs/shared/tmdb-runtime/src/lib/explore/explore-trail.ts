import { parseExploreNodeKey } from './explore-graph';

/** Steps the Explore trail keeps; older ones fall off the front. */
export const EXPLORE_TRAIL_LIMIT = 8;

/** The `path` query parameter → valid node keys, oldest first. */
export function parseExploreTrail(value: string | null | undefined): string[] {
    const keys = (value ?? '')
        .split(',')
        .map((key) => key.trim())
        .filter((key) => parseExploreNodeKey(key) !== null);
    return [...new Set(keys)].slice(-EXPLORE_TRAIL_LIMIT);
}

/**
 * The trail after moving to `key`: stepping back onto a node already on it
 * cuts the trail there (like breadcrumbs); a new node is appended.
 */
export function nextExploreTrail(
    trail: readonly string[],
    key: string
): string[] {
    const index = trail.indexOf(key);
    if (index >= 0) return trail.slice(0, index + 1);
    return [...trail, key].slice(-EXPLORE_TRAIL_LIMIT);
}
