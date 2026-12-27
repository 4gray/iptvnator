import { inject, Injectable } from '@angular/core';
import { EPG_RUNTIME_BACKEND, ParentalLockService, SettingsStore } from '@iptvnator/services';
import { epgProviderClockMs } from '@iptvnator/shared/interfaces';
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
    private readonly backend = inject(EPG_RUNTIME_BACKEND);
    private readonly settings = inject(SettingsStore);
    private readonly parentalLock = inject(ParentalLockService);

    /** The saved EPG time correction; Explore reloads when it changes. */
    readonly offsetMinutes = this.settings.resolvedEpgOffsetMinutes;

    get isAvailable(): boolean {
        return typeof this.backend()?.findEpgAirings === 'function';
    }

    async find(
        nodes: readonly ExploreNode[],
        nowMs = Date.now()
    ): Promise<Map<string, ExploreAiring[]>> {
        const queries = exploreAiringQueries(nodes);
        const bridge = this.backend();
        if (typeof bridge?.findEpgAirings !== 'function' || !queries.length)
            return new Map();
        // The stored lock flags are not trusted while the lock withholds all.
        if (this.parentalLock.withholdsEverything()) return new Map();
        const lockVersion = this.parentalLock.version();
        // Query in the provider's clock, show in the corrected one, as the guide does.
        const offset = this.offsetMinutes();
        const fromMs = epgProviderClockMs(nowMs, offset);
        const answer = await bridge.findEpgAirings({
            queries,
            fromMs,
            toMs: fromMs + EXPLORE_AIRINGS_WINDOW_MS,
        });
        // A reply from before a lock change may name channels now withheld.
        if (
            this.parentalLock.version() !== lockVersion ||
            this.parentalLock.withholdsEverything()
        )
            return new Map();
        return toExploreAirings(answer, offset);
    }
}
