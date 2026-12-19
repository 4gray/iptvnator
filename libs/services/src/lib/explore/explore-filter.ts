import type { ExploreLink } from './explore-graph';

/** What the map and the panel list show of a graph's links. */
export type ExploreFilter =
    'all' | 'people' | 'titles' | 'available' | 'on-air';

export const EXPLORE_FILTERS: readonly ExploreFilter[] = [
    'all',
    'people',
    'titles',
    'available',
    'on-air',
];

type KeySet = { has(key: string): boolean };

function matches(
    link: ExploreLink,
    filter: ExploreFilter,
    available: KeySet,
    onAir: KeySet
): boolean {
    switch (filter) {
        case 'people':
            return link.node.kind === 'person';
        case 'titles':
            return link.node.kind !== 'person';
        case 'available':
            return available.has(link.node.key);
        case 'on-air':
            return onAir.has(link.node.key);
        default:
            return true;
    }
}

export function filterExploreLinks(
    links: readonly ExploreLink[],
    filter: ExploreFilter,
    available: KeySet,
    onAir: KeySet
): ExploreLink[] {
    return links.filter((link) => matches(link, filter, available, onAir));
}

/** How many links each filter would show. */
export function countExploreFilters(
    links: readonly ExploreLink[],
    available: KeySet,
    onAir: KeySet
): Record<ExploreFilter, number> {
    const counts = {} as Record<ExploreFilter, number>;
    for (const filter of EXPLORE_FILTERS) {
        counts[filter] = filterExploreLinks(
            links,
            filter,
            available,
            onAir
        ).length;
    }
    return counts;
}

/**
 * Filters worth offering: "all" plus every filter that would show some but
 * not all of the links. With nothing to narrow, no chips are shown.
 */
export function offeredExploreFilters(
    counts: Record<ExploreFilter, number>
): ExploreFilter[] {
    const offered = EXPLORE_FILTERS.filter(
        (filter) =>
            filter === 'all' ||
            (counts[filter] > 0 && counts[filter] < counts.all)
    );
    return offered.length > 1 ? offered : [];
}
