import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { effect, inject, Signal, signal, untracked } from '@angular/core';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { EpgProgram, epgProviderClockMs } from '@iptvnator/shared/interfaces';
import { createUnifiedLiveEpgLoadState } from './unified-live-epg-refresh';

export interface UnifiedLiveEpgMap {
    /** What is on now, per collection row, for the channel rail. */
    readonly programs: Signal<Map<string, EpgProgram | null>>;
    load(items: UnifiedCollectionItem[]): void;
    /** Load unless these are the rows just loaded in another order. */
    loadChanged(items: UnifiedCollectionItem[]): void;
    /** Load only when the last answer is too old to still trust. */
    refreshStale(items: UnifiedCollectionItem[]): void;
    clear(): void;
}

/**
 * The "now playing" programme of every row in the live rail. Must run in an
 * injection context (the hosting component's field initializer).
 */
export function createUnifiedLiveEpgMap(options: {
    supportsEpg: boolean;
    items: Signal<UnifiedCollectionItem[]>;
    progressTick: Signal<number>;
    /** EPG display offset; the map answers "what is on at that clock". */
    offsetMinutes: Signal<number>;
}): UnifiedLiveEpgMap {
    const streamResolver = inject(StreamResolverService);
    const preferences = inject(EpgPreferencesService);
    const programs = signal<Map<string, EpgProgram | null>>(new Map());
    const loadState = createUnifiedLiveEpgLoadState();
    let requestId = 0;
    const uncovered = new Set<string>();
    let pollUntil = 0;

    const load = (items: UnifiedCollectionItem[]): void => {
        // Only the latest load may install its map: an older one — started
        // under a previous display offset or item set — must not overwrite
        // the refreshed result when it completes last.
        const currentRequestId = ++requestId;
        if (!preferences.enabled()) {
            programs.set(new Map());
            return;
        }
        loadState.mark(items);
        void streamResolver.loadEpgForItems(items).then((epgMap) => {
            if (preferences.enabled() && currentRequestId === requestId) {
                uncovered.clear();
                for (const [key, program] of epgMap) {
                    if (program === null) uncovered.add(key);
                }
                pollUntil = Date.now() + 10 * 60_000;
                programs.set(epgMap);
            }
        });
    };

    effect(() => {
        const tick = options.progressTick();
        if (!tick) return;
        void untracked(async () => {
            const current = programs();
            if (!preferences.enabled() || !current.size) return;
            const now = epgProviderClockMs(Date.now(), options.offsetMinutes());
            const expired = options.items().filter((item) => {
                if (item.sourceType !== 'm3u') return false;
                const key = collectionEpgKey(item);
                if (!key) return false;
                const program = current.get(key);
                return (
                    (program === null &&
                        (!uncovered.has(key) ||
                            Date.now() < pollUntil ||
                            tick % 10 === 0)) ||
                    (program && Date.parse(program.stop) <= now)
                );
            });
            if (!expired.length) return;

            const id = requestId;
            const updates = await streamResolver.loadEpgForItems(expired);
            if (
                id !== requestId ||
                current !== programs() ||
                !preferences.enabled()
            ) {
                return;
            }
            for (const [key, program] of updates) {
                if (program) uncovered.delete(key);
            }
            programs.set(new Map([...current, ...updates]));
        });
    });

    // A changed display offset reloads the map; the request id above drops
    // the older load. The first run only records the initial value.
    let appliedOffsetMinutes: number | null = null;
    effect(() => {
        const enabled = preferences.enabled();
        if (!enabled) {
            requestId++;
            programs.set(new Map());
            appliedOffsetMinutes = null;
            return;
        }
        const offsetMinutes = options.offsetMinutes();
        if (appliedOffsetMinutes === offsetMinutes) {
            return;
        }
        const isInitial = appliedOffsetMinutes === null;
        appliedOffsetMinutes = offsetMinutes;
        if (isInitial || !options.supportsEpg) {
            return;
        }
        load(untracked(() => options.items()));
    });

    return {
        programs: programs.asReadonly(),
        load,
        loadChanged(items): void {
            if (!loadState.isFresh() || !loadState.isReorder(items)) {
                load(items);
            }
        },
        refreshStale(items): void {
            if (!loadState.isFresh()) load(items);
        },
        clear(): void {
            requestId += 1;
            loadState.reset();
            programs.set(new Map());
        },
    };
}

/** Live surfaces use effective guides; settings still expose raw capabilities. */
export function createUnifiedLiveEpgVisibility() {
    const preferences = inject(EpgPreferencesService);
    const runtime = inject(RuntimeCapabilitiesService);
    return {
        get xmltv(): boolean {
            return preferences.enabled() && runtime.supportsEpg;
        },
        get provider(): boolean {
            return preferences.enabled() && runtime.supportsProviderEpg;
        },
        get any(): boolean {
            return this.xmltv || this.provider;
        },
    };
}
