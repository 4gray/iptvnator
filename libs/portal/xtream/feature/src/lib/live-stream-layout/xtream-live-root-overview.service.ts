import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import {
    LIVE_OVERVIEW_VIEW_MODE_UI,
    liveOverviewViewModes,
    restoreLiveOverviewViewMode,
    type LiveOverviewViewMode,
} from '@iptvnator/portal/shared/util';
import { RecentlyAddedLiveEpg } from '../recently-added/recently-added-live-epg';
import type { RecentlyAddedItem } from '../recently-added/recently-added.utils';

/** The key a grid card or a list row carries for its channel. */
function liveRootCardKey(item: Record<string, unknown>): string {
    return String(
        item['id'] ??
            item['stream_id'] ??
            item['series_id'] ??
            item['xtream_id'] ??
            item['movie_id']
    );
}

const VIEW_MODE_KEY = 'xtream-live-overview-view-mode';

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

    readonly viewMode = signal<LiveOverviewViewMode>(
        restoreLiveOverviewViewMode(VIEW_MODE_KEY)
    );
    /** List first on a phone, where it is the view the overview opens in. */
    readonly viewModes = liveOverviewViewModes();
    readonly viewModeUi = LIVE_OVERVIEW_VIEW_MODE_UI;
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

    readonly keyOf = liveRootCardKey;

    /** The channels on screen, by the key their card carries. */
    setVisible(
        items: readonly Record<string, unknown>[],
        keys: readonly string[]
    ): void {
        const byKey = new Map(
            items.map((item) => [liveRootCardKey(item), item] as const)
        );
        this.liveEpg.setVisible(
            keys
                .map((key) => byKey.get(key))
                .filter(Boolean) as unknown as RecentlyAddedItem[]
        );
    }

    /** The overview left the screen: stop refreshing its channels. */
    readonly clearVisible = (): void => {
        // Nothing was ever asked for when the guide was never created.
        this.guide?.setVisible([]);
    };
}
