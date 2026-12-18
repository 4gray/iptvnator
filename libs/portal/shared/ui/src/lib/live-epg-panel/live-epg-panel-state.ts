import { computed, inject, Signal, signal } from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import { EpgViewMode } from '@iptvnator/shared/interfaces';
import {
    LiveEpgPanelState,
    persistLiveEpgPanelState,
    restoreLiveEpgPanelState,
} from '@iptvnator/portal/shared/util';
import { getTodayEpgDateKey } from '@iptvnator/ui/epg';

/**
 * What every live EPG panel host (Xtream, Stalker, M3U, the collection live
 * tab) keeps the same way: the collapsed/expanded state shared through
 * localStorage, the day on screen, and the view chosen in settings. The
 * views step through days themselves and report the result as a date.
 */
export interface LiveEpgPanelStateController {
    readonly isCollapsed: Signal<boolean>;
    readonly selectedDate: Signal<string>;
    /** Live EPG panel layout chosen in settings: timeline or list. */
    readonly viewMode: Signal<EpgViewMode>;
    setCollapsed(collapsed: boolean): void;
    selectDate(selectedDate: string): void;
}

/**
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function createLiveEpgPanelState(): LiveEpgPanelStateController {
    const state = signal<LiveEpgPanelState>(restoreLiveEpgPanelState());
    const selectedDate = signal(getTodayEpgDateKey());

    return {
        isCollapsed: computed(() => state() === 'collapsed'),
        selectedDate: selectedDate.asReadonly(),
        viewMode: inject(SettingsStore).resolvedEpgViewMode,
        setCollapsed(collapsed: boolean): void {
            const next: LiveEpgPanelState = collapsed
                ? 'collapsed'
                : 'expanded';
            state.set(next);
            persistLiveEpgPanelState(next);
        },
        selectDate(nextDate: string): void {
            selectedDate.set(nextDate);
        },
    };
}
