import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { RecentlyAddedLiveEpg } from '../recently-added/recently-added-live-epg';
import type { RecentlyAddedItem } from '../recently-added/recently-added.utils';

export type LiveRootViewMode = 'grid' | 'list';

const VIEW_MODE_KEY = 'xtream-live-overview-view-mode';

function restoreViewMode(): LiveRootViewMode {
    try {
        return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
        return 'grid';
    }
}

/**
 * The "All channels" overview of an Xtream source: grid or list, and what is
 * on air for the channels on screen. The guide comes through the same queue
 * as the channel list, so both show the same programme.
 */
@Injectable()
export class XtreamLiveRootOverview {
    private readonly injector = inject(Injector);
    private guide: RecentlyAddedLiveEpg | null = null;

    /** Created with the first overview shown, not with every live page. */
    private get liveEpg(): RecentlyAddedLiveEpg {
        return (this.guide ??= this.injector.get(RecentlyAddedLiveEpg));
    }

    readonly viewMode = signal<LiveRootViewMode>(restoreViewMode());
    readonly showEpg = computed(() => this.liveEpg.enabled());

    setViewMode(mode: string): void {
        if (mode !== 'grid' && mode !== 'list') return;
        this.viewMode.set(mode);
        try {
            localStorage.setItem(VIEW_MODE_KEY, mode);
        } catch {
            // Storage may be unavailable; the choice then lasts the session.
        }
    }

    /** Adds the programme on air to each channel, for the cards and rows. */
    withPrograms<T extends Record<string, unknown>>(items: readonly T[]) {
        return items.map((item) => {
            const channel = item as unknown as RecentlyAddedItem;
            const program = this.liveEpg.program(channel);
            return {
                ...item,
                epgProgram: program ?? undefined,
                epgProgress: this.liveEpg.view(channel).progress ?? 0,
                epgPending: this.liveEpg.view(channel).pending,
            };
        });
    }

    /** The channels on screen, by index into `items`. */
    setVisible(
        items: readonly Record<string, unknown>[],
        indexes: readonly number[]
    ): void {
        this.liveEpg.setVisible(
            indexes
                .map((index) => items[index])
                .filter(Boolean) as unknown as RecentlyAddedItem[]
        );
    }
}
