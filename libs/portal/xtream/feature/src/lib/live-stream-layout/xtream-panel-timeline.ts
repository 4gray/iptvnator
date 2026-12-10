import {
    computed,
    inject,
    Injector,
    type ProviderToken,
    type Signal,
} from '@angular/core';
import {
    type PortalChannelSortMode,
    sortPortalChannelItems,
} from '@iptvnator/portal/shared/util';
import {
    EpgQueueService,
    type XtreamCredentials,
} from '@iptvnator/portal/xtream/data-access';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import type {
    EpgGuideCatchUp,
    EpgGuideChannel,
    EpgGuideWindow,
    PanelTimelineLoad,
} from '@iptvnator/ui/epg';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import {
    type EpgRefreshContribution,
    type EpgRefreshParticipant,
    epgQueueEntryFor,
    xtreamCredentialsOf,
} from '../portal-channels-list/epg-refresh-coordinator.service';
import { createXtreamGuideCatchUp } from './xtream-live-archive-actions';
import {
    sameXtreamChannelCopy,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

/** How long one chunk waits for the queue before its late rows show empty. */
export const XTREAM_PANEL_TIMELINE_WAIT_MS = 10_000;

type Playlist = Parameters<typeof xtreamCredentialsOf>[0] & { id: string };

export interface XtreamPanelTimelineDeps {
    readonly items: Signal<readonly XtreamLiveChannelItem[]>;
    readonly sortMode: Signal<PortalChannelSortMode>;
    readonly activeItem: Signal<XtreamLiveChannelItem | null>;
    readonly stripCountryPrefix: Signal<boolean | undefined>;
    readonly playlist: Signal<Playlist | null | undefined>;
    readonly offsetMinutes: () => number;
    readonly supportsCatchUp: boolean;
    /** Resolved on first use: the queue's API chain is only needed once the timeline loads. */
    readonly queue: () => EpgQueueService;
    /** Joins the channel lists' shared EPG refresh tick; returns the leave function. */
    readonly joinRefresh?: (participant: EpgRefreshParticipant) => () => void;
    readonly tune: (
        item: XtreamLiveChannelItem,
        displayed: readonly XtreamLiveChannelItem[]
    ) => void;
    readonly playArchive: (
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        displayed: readonly XtreamLiveChannelItem[]
    ) => void;
}

function displayName(item: XtreamLiveChannelItem): string {
    return item.title || item.name || '';
}

/** A getter for `token`, resolved from the caller's injector on first call. */
export function lazyInject<T>(token: ProviderToken<T>): () => T {
    const injector = inject(Injector);
    let value: T | undefined;
    return () => (value ??= injector.get(token));
}

/**
 * The fullscreen panel's timeline for an Xtream category. Programmes are the
 * short-EPG previews the channel list already uses, read from and requested
 * through the same throttled `EpgQueueService`: the timeline adds no provider
 * request the list would not make for the same visible rows.
 */
export function createXtreamPanelTimeline(deps: XtreamPanelTimelineDeps) {
    const sorted = computed(() =>
        sortPortalChannelItems(deps.items(), deps.sortMode(), displayName)
    );
    const byId = computed(
        () => new Map(sorted().map((item) => [String(item.xtream_id), item]))
    );
    const rows = computed<EpgGuideChannel[]>(() => {
        const strip = deps.stripCountryPrefix();
        return sorted().map((item, index) => ({
            id: String(item.xtream_id),
            number: index + 1,
            name: applyChannelNameStrip(displayName(item), strip),
            logoUrl: item.poster_url || item.stream_icon || null,
            epgKey: String(item.xtream_id),
        }));
    });
    const activeRowId = computed(() => {
        const active = deps.activeItem();
        if (!active) return null;
        const row = byId().get(String(active.xtream_id));
        return row && sameXtreamChannelCopy(row, active)
            ? String(row.xtream_id)
            : null;
    });
    const itemsOf = (displayed: readonly EpgGuideChannel[]) =>
        displayed
            .map((row) => byId().get(row.id))
            .filter((item): item is XtreamLiveChannelItem => !!item);

    /** Streams a pending `loadPrograms` call still waits for, with a count of callers. */
    const outstanding = new Map<number, number>();
    const wantedItems = () =>
        [...outstanding.keys()]
            .map((id) => byId().get(String(id)))
            .filter((entry): entry is XtreamLiveChannelItem => !!entry);
    // While anything is outstanding the timeline takes part in the channel
    // lists' shared refresh tick, so their merged request keeps its rows
    // queued instead of replacing them.
    let leaveRefresh: (() => void) | null = null;
    const refreshContribution = (): EpgRefreshContribution | null => {
        const playlist = deps.playlist();
        const wanted = wantedItems();
        if (!playlist || !wanted.length) return null;
        return {
            playlistId: playlist.id,
            credentials: xtreamCredentialsOf(playlist),
            visibleStreamIds: wanted.map((entry) => entry.xtream_id),
            staleEntries: wanted.map((entry) =>
                epgQueueEntryFor(entry, playlist.id)
            ),
        };
    };
    const track = (items: readonly XtreamLiveChannelItem[], delta: 1 | -1) => {
        for (const item of items) {
            const left = (outstanding.get(item.xtream_id) ?? 0) + delta;
            if (left > 0) outstanding.set(item.xtream_id, left);
            else outstanding.delete(item.xtream_id);
        }
        if (outstanding.size && !leaveRefresh && deps.joinRefresh) {
            leaveRefresh = deps.joinRefresh(refreshContribution);
        } else if (!outstanding.size && leaveRefresh) {
            leaveRefresh();
            leaveRefresh = null;
        }
    };
    const loadPrograms: PanelTimelineLoad = async (window) => {
        const playlist = deps.playlist();
        const result = new Map<string, EpgProgram[] | null>();
        if (!playlist) return result;
        const credentials = xtreamCredentialsOf(playlist);
        const queue = deps.queue();
        const items = itemsOf(window.channels);
        const read = (item: XtreamLiveChannelItem) => {
            const cached = queue.getCached(item.xtream_id, credentials);
            if (cached) {
                result.set(
                    String(item.xtream_id),
                    cached.map(toSharedEpgProgram)
                );
            }
            return cached !== null;
        };
        const missing = items.filter((item) => !read(item));
        if (missing.length) {
            // The queue replaces its pending list on every enqueue, so each
            // call re-sends every stream an earlier, still-waiting call asked
            // for; otherwise a scroll would drop rows that are still on screen.
            track(missing, 1);
            let unanswered: ReadonlySet<number> = new Set();
            try {
                unanswered = await waitForQueue(
                    queue,
                    missing,
                    credentials,
                    window,
                    () => {
                        const wanted = wantedItems();
                        return queue.enqueue(
                            wanted.map((entry) =>
                                epgQueueEntryFor(entry, playlist.id)
                            ),
                            new Set(
                                [...items, ...wanted].map(
                                    (entry) => entry.xtream_id
                                )
                            ),
                            credentials
                        );
                    }
                );
            } finally {
                track(missing, -1);
            }
            missing.forEach((item) => {
                // No answer before the wait ran out: ask again later rather
                // than show the row as having no programmes.
                if (!read(item) && unanswered.has(item.xtream_id)) {
                    result.set(String(item.xtream_id), null);
                }
            });
        }
        return result;
    };

    const catchUp: EpgGuideCatchUp | undefined = deps.supportsCatchUp
        ? createXtreamGuideCatchUp(
              deps.offsetMinutes,
              (row) => byId().get(row.id),
              (program, item, displayed) =>
                  deps.playArchive(program, item, itemsOf(displayed))
          )
        : undefined;

    return {
        rows,
        activeRowId,
        loadPrograms,
        catchUp,
        activate(row: EpgGuideChannel): void {
            const item = byId().get(row.id);
            if (item) deps.tune(item, sorted());
        },
    };
}

/**
 * Resolves once every `missing` stream reported, the wait ran out or the
 * window was aborted, with the streams that never reported.
 */
function waitForQueue(
    queue: EpgQueueService,
    missing: readonly XtreamLiveChannelItem[],
    credentials: XtreamCredentials,
    window: EpgGuideWindow,
    enqueue: () => Promise<void>
): Promise<ReadonlySet<number>> {
    return new Promise<ReadonlySet<number>>((resolve) => {
        const waiting = new Set(missing.map((item) => item.xtream_id));
        const finish = () => {
            subscription.unsubscribe();
            clearTimeout(timer);
            window.signal?.removeEventListener('abort', finish);
            resolve(waiting);
        };
        const subscription = queue.epgResult$.subscribe((update) => {
            if (!queue.isResultFor(update, credentials)) return;
            if (waiting.delete(update.streamId) && waiting.size === 0) {
                finish();
            }
        });
        const timer = setTimeout(finish, XTREAM_PANEL_TIMELINE_WAIT_MS);
        window.signal?.addEventListener('abort', finish, { once: true });
        enqueue().catch(finish);
    });
}
