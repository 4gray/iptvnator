import { Injectable } from '@angular/core';
import type { ExploreNode } from './explore-graph';
import {
    EXPLORE_AIRINGS_WINDOW_MS,
    exploreAiringQueries,
    toExploreAirings,
    type ExploreAiring,
} from './explore-airings';

/**
 * Explore "On air": which graph titles the uploaded XMLTV schedule airs in
 * the next 48 hours. Desktop only; the PWA has no programme database.
 */
@Injectable({ providedIn: 'root' })
export class ExploreAiringsService {
    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.findEpgAirings === 'function'
        );
    }

    async find(
        nodes: readonly ExploreNode[],
        nowMs = Date.now()
    ): Promise<Map<string, ExploreAiring[]>> {
        const queries = exploreAiringQueries(nodes);
        const bridge = this.isAvailable ? window.electron : null;
        if (!bridge?.findEpgAirings || !queries.length) return new Map();
        const answer = await bridge.findEpgAirings({
            queries,
            fromMs: nowMs,
            toMs: nowMs + EXPLORE_AIRINGS_WINDOW_MS,
        });
        return toExploreAirings(answer);
    }
}
