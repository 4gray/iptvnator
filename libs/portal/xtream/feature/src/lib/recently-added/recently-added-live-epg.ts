import {
    DestroyRef,
    Injectable,
    computed,
    inject,
    signal,
} from '@angular/core';
import {
    EpgQueueService,
    type EpgQueueResult,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    epgProviderClockMs,
    formatEpgTimeRange,
    type EpgItem,
    type EpgProgram,
} from '@iptvnator/shared/interfaces';
import {
    epgProgramProgressPercent,
    hasEpgProgramEnded,
    pickAiringOrUpcomingEpgItem,
    pickEpgPreviewItem,
    toSharedEpgProgram,
} from '../portal-channels-list/epg-preview-program';
import {
    epgQueueEntryFor,
    EpgRefreshContribution,
    EpgRefreshCoordinator,
    xtreamCredentialsOf,
} from '../portal-channels-list/epg-refresh-coordinator.service';
import { EpgRefillLimiter } from '../portal-channels-list/epg-refill-limiter.service';
import type { RecentlyAddedItem } from './recently-added.utils';

/** What a channel card shows about the programme on air. */
export interface RecentlyAddedLiveEpgView {
    readonly nowTitle: string | null;
    readonly progress: number | null;
    readonly timeRange: string | null;
    /** Asked for and not answered yet. */
    readonly pending: boolean;
    /** The guide has a programme for it (the LIVE row is shown). */
    readonly onAir: boolean;
}

const NO_GUIDE: RecentlyAddedLiveEpgView = {
    nowTitle: null,
    progress: null,
    timeRange: null,
    pending: false,
    onAir: false,
};

export function recentlyAddedStreamId(item: RecentlyAddedItem): number | null {
    const id = Number(item.xtream_id ?? item.stream_id ?? item.id);
    return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * "What is on air" for the channel cards of the Recently added page, through
 * the same throttled queue and shared refresh tick as the Live TV list, so a
 * channel shows the same programme in both places and the two never ask the
 * provider twice. Only cards on screen are asked for (`setVisible`).
 * Component-provided: the answers die with the page.
 */
@Injectable()
export class RecentlyAddedLiveEpg {
    private readonly queue = inject(EpgQueueService);
    private readonly store = inject(XtreamStore);
    private readonly settings = inject(SettingsStore);
    private readonly preferences = inject(EpgPreferencesService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly refill = inject(EpgRefillLimiter);
    private readonly logger = createLogger('RecentlyAddedLiveEpg');

    /** Answers by stream id; `null` = the guide has nothing for it. */
    private readonly programs = signal<ReadonlyMap<number, EpgProgram | null>>(
        new Map()
    );
    private readonly visibleIds = signal<ReadonlySet<number>>(new Set());
    private readonly clockMs = signal(Date.now());
    private visible: readonly RecentlyAddedItem[] = [];
    private playlistId: string | null = null;

    readonly enabled = computed(
        () => this.preferences.enabled() && this.runtime.supportsProviderEpg
    );

    constructor() {
        const results = this.queue.epgResult$.subscribe((result) =>
            this.onResult(result)
        );
        const leave = inject(EpgRefreshCoordinator).register(() =>
            this.refresh()
        );
        inject(DestroyRef).onDestroy(() => {
            results.unsubscribe();
            leave();
        });
    }

    view(item: RecentlyAddedItem): RecentlyAddedLiveEpgView {
        const id = recentlyAddedStreamId(item);
        if (!this.enabled() || id === null) return NO_GUIDE;
        const programs = this.programs();
        if (!programs.has(id)) {
            return { ...NO_GUIDE, pending: this.visibleIds().has(id) };
        }
        const program = programs.get(id);
        if (!program) return NO_GUIDE;
        const offset = this.settings.resolvedEpgOffsetMinutes();
        return {
            nowTitle: program.title?.trim() || null,
            progress: epgProgramProgressPercent(
                program,
                epgProviderClockMs(this.clockMs(), offset)
            ),
            timeRange: formatEpgTimeRange(program, offset),
            pending: false,
            onAir: true,
        };
    }

    /** The programme shown for `item`, for views that render it themselves. */
    program(item: RecentlyAddedItem): EpgProgram | null {
        const id = recentlyAddedStreamId(item);
        if (!this.enabled() || id === null) return null;
        return this.programs().get(id) ?? null;
    }

    /** The channel cards now on screen; asks for the ones not answered. */
    setVisible(channels: readonly RecentlyAddedItem[]): void {
        this.visible = channels;
        const playlist = this.currentPlaylist();
        if (!playlist) return;
        const credentials = xtreamCredentialsOf(playlist);
        const ids = new Set<number>();
        const missing: RecentlyAddedItem[] = [];
        for (const channel of channels) {
            const id = recentlyAddedStreamId(channel);
            if (id === null) continue;
            ids.add(id);
            if (this.programs().has(id)) continue;
            const cached = this.queue.getCached(id, credentials);
            if (cached === null) missing.push(channel);
            else this.apply(id, pickEpgPreviewItem(cached, this.epgNow()));
        }
        this.visibleIds.set(ids);
        this.request(missing, ids, credentials);
    }

    private currentPlaylist() {
        if (!this.enabled()) return null;
        const playlist = this.store.currentPlaylist();
        if (!playlist?.serverUrl) return null;
        // Stream ids repeat across accounts: another source starts over.
        if (playlist.id !== this.playlistId) {
            this.playlistId = playlist.id;
            this.programs.set(new Map());
        }
        return playlist;
    }

    private onResult(result: EpgQueueResult): void {
        const { streamId, items } = result;
        const playlist = this.store.currentPlaylist();
        if (
            !playlist?.serverUrl ||
            !this.visibleIds().has(streamId) ||
            // A late answer for another account: stream ids repeat.
            !this.queue.isResultFor(result, xtreamCredentialsOf(playlist))
        ) {
            return;
        }
        const shown = this.programs().get(streamId);
        // A row that already shows a programme only moves forward (#767).
        const program = shown
            ? pickAiringOrUpcomingEpgItem(items, this.epgNow())
            : pickEpgPreviewItem(items, this.epgNow());
        if (program || shown === undefined) this.apply(streamId, program);
        if (
            program &&
            !hasEpgProgramEnded(toSharedEpgProgram(program), this.epgNow())
        ) {
            // The guide is flowing, so the next gap may refill straight away.
            this.refill.release(playlist.id, streamId);
        }
    }

    /**
     * The shared one-minute tick: moves progress and refills guides, the same
     * way the Live TV list does. A channel whose programmes have all ended,
     * or whose guide was empty or failed, is looked up again: from the
     * queue's cache while it holds something on air, otherwise from the
     * provider. An empty answer stays cached on purpose until it expires, so
     * an EPG-less channel is asked again only every few minutes.
     */
    private refresh(): EpgRefreshContribution | null {
        const wallClockNow = Date.now();
        this.clockMs.set(wallClockNow);
        const playlist = this.currentPlaylist();
        if (!playlist || this.visible.length === 0) return null;
        const credentials = xtreamCredentialsOf(playlist);
        const now = this.epgNow();
        const stale: RecentlyAddedItem[] = [];
        for (const channel of this.visible) {
            const id = recentlyAddedStreamId(channel);
            if (id === null) continue;
            const shown = this.programs().get(id);
            if (shown && !hasEpgProgramEnded(shown, now)) continue;
            const cached = this.queue.getCached(id, credentials);
            if (cached === null) {
                stale.push(channel);
                continue;
            }
            const replacement = pickAiringOrUpcomingEpgItem(cached, now);
            if (replacement) {
                this.apply(id, replacement);
                continue;
            }
            // Nothing on air in the cache. An empty guide stays empty until
            // the entry expires; an exhausted one is dropped (the queue skips
            // cached streams) and asked for again, the card showing "loading".
            if (
                cached.length === 0 ||
                !this.refill.claim(playlist.id, id, wallClockNow)
            ) {
                if (shown !== null) this.apply(id, null);
                continue;
            }
            this.forget(id);
            this.queue.invalidate(id);
            stale.push(channel);
        }
        this.refill.forgetExpired(wallClockNow);
        if (stale.length === 0) return null;
        return {
            playlistId: playlist.id,
            credentials,
            visibleStreamIds: [...this.visibleIds()],
            staleEntries: stale.map((channel) => this.entryFor(channel)),
        };
    }

    private request(
        channels: RecentlyAddedItem[],
        visibleIds: Set<number>,
        credentials: ReturnType<typeof xtreamCredentialsOf>
    ): void {
        if (channels.length === 0) return;
        this.queue
            .enqueue(
                channels.map((channel) => this.entryFor(channel)),
                visibleIds,
                credentials
            )
            .catch((error) => {
                // An Xtream failure carries the stream URL, credentials included.
                this.logger.warn('EPG enqueue failed', error);
            });
    }

    private entryFor(channel: RecentlyAddedItem) {
        return epgQueueEntryFor(
            {
                xtream_id: recentlyAddedStreamId(channel) ?? 0,
                epg_channel_id: channel.epg_channel_id,
                name: channel.name,
                title: channel.title,
            },
            this.playlistId
        );
    }

    private apply(streamId: number, item: EpgItem | null): void {
        this.programs.update((current) => {
            const next = new Map(current);
            next.set(streamId, item ? toSharedEpgProgram(item) : null);
            return next;
        });
    }

    private forget(streamId: number): void {
        this.programs.update((current) => {
            const next = new Map(current);
            next.delete(streamId);
            return next;
        });
    }

    private epgNow(): number {
        return epgProviderClockMs(
            Date.now(),
            this.settings.resolvedEpgOffsetMinutes()
        );
    }
}
