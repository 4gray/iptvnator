import type { TmdbMultiSearchResult } from '@iptvnator/shared/tmdb';
import {
    explorePersonNode,
    exploreTitleNode,
    type ExploreNode,
} from './explore-graph';

/** Results offered for one query. */
export const EXPLORE_SEARCH_LIMIT = 8;
/** Shorter queries are not sent. */
export const EXPLORE_SEARCH_MIN_LENGTH = 2;

/** `/search/multi` rows → nodes, in TMDB's own ranking. */
export function mapExploreSearchResults(
    results: readonly TmdbMultiSearchResult[],
    limit = EXPLORE_SEARCH_LIMIT
): ExploreNode[] {
    const seen = new Set<string>();
    const nodes: ExploreNode[] = [];
    for (const result of results) {
        const node =
            result.media_type === 'person'
                ? explorePersonNode({
                      id: result.id,
                      name: result.name ?? '',
                      profile_path: result.profile_path,
                  })
                : result.media_type === 'movie' || result.media_type === 'tv'
                  ? exploreTitleNode(result, result.media_type)
                  : null;
        if (!node || seen.has(node.key)) continue;
        seen.add(node.key);
        nodes.push(node);
        if (nodes.length === limit) break;
    }
    return nodes;
}
