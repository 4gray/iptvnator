import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { effect, inject, Signal, signal, untracked } from '@angular/core';
import { StreamResolverService } from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { EpgProgram } from '@iptvnator/shared/interfaces';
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
    /** EPG display offset; the map answers "what is on at that clock". */
    offsetMinutes: Signal<number>;
}): UnifiedLiveEpgMap {
    const streamResolver = inject(StreamResolverService);
    const preferences = inject(EpgPreferencesService);
    const programs = signal<Map<string, EpgProgram | null>>(new Map());
    const loadState = createUnifiedLiveEpgLoadState();
    let requestId = 0;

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
                programs.set(epgMap);
            }
        });
    };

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
