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
import type { RecentlyAddedItem } from './recently-added.utils';

/** What a channel card shows about the programme on air. */
export interface RecentlyAddedLiveEpgView {
    readonly nowTitle: string | null;
    readonly progress: number | null;
    readonly timeRange: string | null;
    /** Asked for and not answered yet. */
    readonly pending: boolean;
}

const NO_GUIDE: RecentlyAddedLiveEpgView = {
    nowTitle: null,
    progress: null,
    timeRange: null,
    pending: false,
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
        };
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
    }

    /** The shared one-minute tick: move progress, refill ended guides. */
    private refresh(): EpgRefreshContribution | null {
        this.clockMs.set(Date.now());
        const playlist = this.currentPlaylist();
        if (!playlist || this.visible.length === 0) return null;
        const credentials = xtreamCredentialsOf(playlist);
        const now = this.epgNow();
        const stale: RecentlyAddedItem[] = [];
        for (const channel of this.visible) {
            const id = recentlyAddedStreamId(channel);
            const shown = id === null ? null : this.programs().get(id);
            if (id === null || !shown || !hasEpgProgramEnded(shown, now)) {
                continue;
            }
            // The queue's cache expires after minutes, which bounds refills.
            const cached = this.queue.getCached(id, credentials);
            if (cached === null) stale.push(channel);
            else this.apply(id, pickAiringOrUpcomingEpgItem(cached, now));
        }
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

    private epgNow(): number {
        return epgProviderClockMs(
            Date.now(),
            this.settings.resolvedEpgOffsetMinutes()
        );
    }
}
