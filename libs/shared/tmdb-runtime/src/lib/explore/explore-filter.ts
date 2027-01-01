import type { ExploreAirings } from './explore-airings';
import type { ExploreLink, ExploreNodeKind } from './explore-graph';
import type { ExploreAvailability } from './explore-library';

/** `library`: titles the user has. `on-air`: titles on TV in the window. */
export type ExploreScopeFilter = 'all' | 'library' | 'on-air';
export type ExploreKindFilter = 'all' | ExploreNodeKind;

export interface ExploreFilter {
    readonly scope: ExploreScopeFilter;
    readonly kind: ExploreKindFilter;
}

export const EXPLORE_FILTER_ALL: ExploreFilter = { scope: 'all', kind: 'all' };

export function isExploreFilterActive(filter: ExploreFilter): boolean {
    return filter.scope !== 'all' || filter.kind !== 'all';
}

/**
 * The links a filter keeps. A scope other than `all` is about titles, so
 * it drops people: nobody is "in the library" or "on air".
 */
export function filterExploreLinks(
    links: readonly ExploreLink[],
    filter: ExploreFilter,
    availability: ExploreAvailability,
    airings: ExploreAirings
): ExploreLink[] {
    return links.filter(({ node }) => {
        if (filter.kind !== 'all' && node.kind !== filter.kind) return false;
        if (filter.scope === 'library') return availability.has(node.key);
        if (filter.scope === 'on-air') return airings.has(node.key);
        return true;
    });
}
