import { inject, Injectable, OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';
import { EpgItem } from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    SettingsStore,
} from '@iptvnator/services';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import { ownerKeyOf } from './epg-queue-owner.util';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { normalizeEpgName } from './epg-name-normalization';
import { resolveManualEpgMappings } from './epg-queue-manual-mappings';
import { requestEpgPreviewWindow } from './epg-queue-provider-request';
import {
    adoptEpgQueueOwner,
    isEpgFailureCoolingDown,
    pruneEpgQueueEphemeralMaps,
} from './epg-queue-state';

export interface EpgQueueResult {
    streamId: number;
    items: EpgItem[];
    /** The account the result belongs to (see `isResultFor`). */
    ownerKey: string | null;
}

interface CacheEntry {
    data: EpgItem[];
    timestamp: number;
}

/**
 * Per-stream metadata supplied at enqueue time. The `epgChannelId` is the
 * key used to look the channel up in the locally-parsed XMLTV when the
 * Xtream provider returns no programs for that stream.
 */
export interface EpgQueueEntry {
    streamId: number;
    epgChannelId?: string | null;
    channelName?: string | null;
    /** Owning playlist — required to resolve manual EPG mappings. */
    playlistId?: string | null;
    /** Set when epgChannelId came from the user's explicit mapping. */
    manualEpgMapping?: boolean;
}

/**
 * Throttled EPG request queue with concurrency control, inter-request
 * delay, and in-memory caching.  Prevents Xtream providers from
 * rate-limiting / banning the client when scrolling through large
 * channel lists.
 *
 * On each `enqueue()`, the service first batch-fetches the locally
 * parsed XMLTV current-program for every entry that has an
 * `epgChannelId` (one IPC, one SQL query). Hits are used immediately,
 * either as the answer (when `preferUploadedEpgOverXtream` is on) or as
 * a fallback when the per-stream Xtream API call returns no programs.
 *
 * Because the XMLTV pre-fetch is async, two overlapping `enqueue` calls
 * (e.g. fast viewport scroll) could otherwise interleave and let an
 * older call commit stale queue state. A generation counter gates every
 * shared-state write behind a "still latest" check so only the most
 * recent call's results are applied.
 */
@Injectable({ providedIn: 'root' })
export class EpgQueueService implements OnDestroy {
    private readonly apiService = inject(XtreamApiService);
    private readonly fallbackService = inject(XtreamXmltvFallbackService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly sourceSubscription = inject(
        EpgSourceSettingsService
    ).changed$.subscribe(() => {
        this.enqueueGeneration++;
        this.queue = [];
        for (const id of new Set([
            ...this.cache.keys(),
            ...this.inFlight,
            ...this.visibleSet,
        ])) {
            this.invalidate(id);
            this.epgResult$.next({
                streamId: id,
                items: [],
                ownerKey: this.ownerKey,
            });
        }
    });
    private readonly logger = createLogger('EpgQueueService');
    private readonly previewLimit = 3;

    private readonly cache = new Map<number, CacheEntry>();
    private queue: number[] = [];
    private readonly inFlight = new Set<number>();
    /** Bumped by invalidate() so a stale in-flight result is discarded. */
    private readonly invalidationEpoch = new Map<number, number>();
    private readonly epgChannelByStreamId = new Map<number, string>();
    private readonly xmltvPreviewByStreamId = new Map<number, EpgItem>();
    private visibleSet = new Set<number>();
    /**
     * The account every per-stream memory belongs to. Stream ids only mean
     * something inside one account (panels number them from 1), so another
     * account's enqueue retires all of it, and the running loop always uses
     * the latest credentials instead of the ones it started with.
     */
    private ownerKey: string | null = null;
    private credentials: XtreamCredentials | null = null;
    private processing = false;
    private enqueueGeneration = 0;
    private readonly failureTimestamps = new Map<number, number>();
    /** Display offset every per-stream memory below was recorded under. */
    private stateOffsetMinutes = this.epgOffsetMinutes();

    private readonly maxConcurrency = 2;
    private readonly delayMs = 200;
    private readonly cacheTtlMs = 5 * 60 * 1000; // 5 minutes
    private readonly failureCooldownMs = 60 * 1000;

    /**
     * Emits EPG results as they arrive, with the account they belong to: a
     * list that already shows another playlist drops them (`isResultFor`).
     */
    readonly epgResult$ = new Subject<EpgQueueResult>();

    /** Whether `result` answers `credentials`' account. */
    isResultFor(
        result: EpgQueueResult,
        credentials: XtreamCredentials
    ): boolean {
        return result.ownerKey === ownerKeyOf(credentials);
    }

    /**
     * The cached preview of `streamId`. Pass the reading list's credentials:
     * a cache filled for another account answers nothing.
     */
    getCached(
        streamId: number,
        credentials?: XtreamCredentials
    ): EpgItem[] | null {
        if (!this.epgPreferences.enabled()) return null;
        if (credentials && ownerKeyOf(credentials) !== this.ownerKey) {
            return null;
        }
        this.retireStateOfPreviousOffset();
        const entry = this.cache.get(streamId);
        if (!entry) return null;
        if (Date.now() - entry.timestamp > this.cacheTtlMs) {
            this.cache.delete(streamId);
            return null;
        }
        return entry.data;
    }

    private epgOffsetMinutes(): number {
        return this.settingsStore.resolvedEpgOffsetMinutes();
    }

    /**
     * Every per-stream memory here — cut windows, cached empty results and
     * failure cooldowns — answers "what is on at the provider clock", so a
     * changed display offset retires all of it at once instead of letting
     * one map or another keep steering the reload. Run on every entry point
     * (`enqueue`, `getCached`, `fetchEpg`); in-flight requests are retired by
     * `fetchEpg` itself when they land.
     */
    private retireStateOfPreviousOffset(): void {
        const current = this.epgOffsetMinutes();
        if (current === this.stateOffsetMinutes) {
            return;
        }
        this.stateOffsetMinutes = current;
        this.cache.clear();
        this.failureTimestamps.clear();
    }

    /**
     * Drop every cached artifact for a stream so the next enqueue refetches
     * it. Used when a manual EPG mapping for the stream changes, since the
     * cached preview/resolution was computed for the previous mapping.
     *
     * Also bumps an invalidation epoch and clears `inFlight`: a request that
     * was already running when the mapping changed carries the pre-change
     * resolution, so its result is discarded (epoch mismatch in `fetchEpg`)
     * and clearing `inFlight` lets the immediate re-enqueue schedule a fresh
     * fetch through the mapping-aware `enqueue()` path.
     */
    invalidate(streamId: number): void {
        this.cache.delete(streamId);
        this.failureTimestamps.delete(streamId);
        this.epgChannelByStreamId.delete(streamId);
        this.xmltvPreviewByStreamId.delete(streamId);
        this.inFlight.delete(streamId);
        this.invalidationEpoch.set(
            streamId,
            (this.invalidationEpoch.get(streamId) ?? 0) + 1
        );
    }

    private isFailureCoolingDown(streamId: number): boolean {
        return isEpgFailureCoolingDown(
            this.failureTimestamps,
            streamId,
            Date.now(),
            this.failureCooldownMs
        );
    }

    private shouldFetch(streamId: number): boolean {
        return (
            this.epgPreferences.enabled() &&
            this.getCached(streamId) === null &&
            !this.isFailureCoolingDown(streamId) &&
            !this.inFlight.has(streamId)
        );
    }

    /**
     * Enqueue stream IDs for EPG fetching.
     *
     * Accepts the legacy `number[]` shape (without `epgChannelId`) for
     * backward compatibility — those entries skip the XMLTV fallback.
     */
    async enqueue(
        streams: ReadonlyArray<EpgQueueEntry | number>,
        visibleIds: Set<number>,
        credentials: XtreamCredentials
    ): Promise<void> {
        if (!this.epgPreferences.enabled()) return;
        this.retireStateOfPreviousOffset();
        this.adoptOwner(credentials);
        const generation = ++this.enqueueGeneration;
        // A pending prefetch owns the latest viewport immediately. This lets
        // the worker drop stale queued IDs while the new XMLTV reads settle.
        this.visibleSet = new Set(visibleIds);
        this.queue = [];

        const normalized: EpgQueueEntry[] = streams.map((entry) =>
            typeof entry === 'number' ? { streamId: entry } : { ...entry }
        );

        // Resolve manual EPG mappings before building the per-EPG-id index.
        // When the user has right-clicked a channel and created a mapping,
        // the stored key is the playlist-scoped Xtream key, not the
        // provider's epg_channel_id.  By resolving upfront we get the
        // correct EPG channel ID for the XMLTV batch call that follows.
        // Guarded so environments without the bridge (PWA) skip the await
        // entirely and the enqueue keeps its original microtask timing.
        if (typeof window.electron?.getEpgMappingsBatch === 'function') {
            await this.resolveManualMappings(normalized);
        }

        // Mapping resolution is asynchronous too. Do not let a superseded
        // enqueue prepare or publish any shared queue state.
        if (generation !== this.enqueueGeneration) return;

        const streamsByEpgId = new Map<string, number[]>();
        for (const entry of normalized) {
            const id = entry.epgChannelId?.trim();
            if (!id) continue;
            const list = streamsByEpgId.get(id) ?? [];
            list.push(entry.streamId);
            streamsByEpgId.set(id, list);
        }

        const batchResult = await this.fetchXmltvCurrentPure(
            Array.from(streamsByEpgId.keys())
        );

        // Name recovery only applies when the provider ID has no XMLTV hit.
        // Resolve names per stream afterwards so a bad shared ID cannot cause
        // one stream's programme to be reused by its siblings.
        const missingNameEntries = normalized.filter((entry) => {
            const id = entry.epgChannelId?.trim();
            return (
                !entry.manualEpgMapping &&
                !!entry.channelName?.trim() &&
                (!id || !batchResult[id])
            );
        });

        if (generation !== this.enqueueGeneration) return;

        // Name recovery is pure preparation too: keep the old preview visible
        // until the whole result is ready to commit atomically.
        let namePreviews: Array<{ streamId: number; item: EpgItem }> = [];
        if (missingNameEntries.length) {
            const normalizedNameByStream = new Map(
                missingNameEntries.map((entry) => [
                    entry.streamId,
                    normalizeEpgName(entry.channelName ?? ''),
                ])
            );
            const names = [
                ...new Set(
                    missingNameEntries.map(
                        (entry) => entry.channelName?.trim() ?? ''
                    )
                ),
            ];
            const idsByName = await this.fallbackService.findChannelIdsByName(names);
            if (generation !== this.enqueueGeneration) return;
            const resolved = missingNameEntries.map((entry) => ({
                entry,
                epgId: idsByName[normalizedNameByStream.get(entry.streamId) ?? ''] ?? null,
            }));
            const uniqueIds = [...new Set(resolved.map(({ epgId }) => epgId).filter((id): id is string => !!id))];
            const nameBatch = await this.fetchXmltvCurrentPure(uniqueIds);
            if (generation !== this.enqueueGeneration) return;
            namePreviews = [];
            for (const { entry, epgId } of resolved) {
                const item = epgId ? nameBatch[epgId] : null;
                if (item) namePreviews.push({ streamId: entry.streamId, item });
            }
        }

        // Commit all shared viewport state synchronously after every async
        // lookup has completed and this call still owns the latest generation.
        this.visibleSet = new Set(visibleIds);
        this.queue = [];
        for (const entry of normalized) {
            const id = entry.epgChannelId?.trim();
            if (id) this.epgChannelByStreamId.set(entry.streamId, id);
            else this.epgChannelByStreamId.delete(entry.streamId);
        }
        pruneEpgQueueEphemeralMaps({
            visibleIds: this.visibleSet,
            inFlightIds: this.inFlight,
            cacheHasData: (id) => this.getCached(id) !== null,
            channelByStreamId: this.epgChannelByStreamId,
            previewByStreamId: this.xmltvPreviewByStreamId,
        });

        for (const entry of normalized) {
            const id = entry.epgChannelId?.trim();
            this.xmltvPreviewByStreamId.delete(entry.streamId);
            if (id && batchResult[id]) this.xmltvPreviewByStreamId.set(entry.streamId, batchResult[id]);
        }
        // Exact provider IDs above retain priority over name-derived results.
        for (const { streamId, item } of namePreviews) {
            if (!batchResult[normalized.find((entry) => entry.streamId === streamId)?.epgChannelId?.trim() ?? '']) {
                this.xmltvPreviewByStreamId.set(streamId, item);
            }
        }
        const preferUploaded =
            this.settingsStore.preferUploadedEpgOverXtream?.() ?? false;

        const ids: number[] = [];
        for (const entry of normalized) {
            if (!this.shouldFetch(entry.streamId)) continue;

            if (preferUploaded) {
                const xmltv = this.xmltvPreviewByStreamId.get(entry.streamId);
                if (xmltv) {
                    this.recordSuccess(entry.streamId, [xmltv]);
                    continue;
                }
            }

            ids.push(entry.streamId);
        }

        this.queue = ids;

        if (!this.processing) {
            this.processQueue();
        }
    }

    /**
     * Switch to `credentials`' account, dropping everything another account
     * left: its cached previews, cooldowns, prefetched XMLTV and queue, and
     * — through the invalidation epoch — the results of its requests still
     * on the wire.
     */
    private adoptOwner(credentials: XtreamCredentials): void {
        this.credentials = credentials;
        this.ownerKey = adoptEpgQueueOwner({
            currentOwner: this.ownerKey,
            nextOwner: ownerKeyOf(credentials),
            cachedIds: this.cache.keys(),
            inFlightIds: this.inFlight,
            invalidate: (id) => this.invalidate(id),
            clearQueue: () => { this.queue = []; },
            clearVisible: () => { this.visibleSet = new Set(); },
            failureTimestamps: this.failureTimestamps,
            channelByStreamId: this.epgChannelByStreamId,
            previewByStreamId: this.xmltvPreviewByStreamId,
        });
    }

    /**
     * Pure XMLTV batch fetch. Runs the IPC and returns the result without
     * mutating any shared state — keeping the await out of the commit
     * path so an older overlapping enqueue cannot pollute the maps after
     * a newer one has already committed.
     */
    private async fetchXmltvCurrentPure(
        epgChannelIds: ReadonlyArray<string>
    ): Promise<Record<string, EpgItem>> {
        if (epgChannelIds.length === 0) return {};
        return this.fallbackService.getCurrentProgramsBatch(epgChannelIds);
    }

    /**
     * Resolve manual EPG mappings for the queued entries.
     *
     * The user may have opened the mapping dialog (right-click → "Map EPG")
     * from any channel list; the stored key is the playlist-scoped Xtream
     * key, which does not match the provider's epg_channel_id, so the batch
     * IPC handler's resolveChannelIds() would miss it.  We resolve here,
     * upfront, so the XMLTV batch call later uses the *mapped* epgChannelId
     * — the actual EPG channel that carries the XMLTV data. A mapping also
     * supplies an epgChannelId to entries whose provider did not send one.
     */
    private async resolveManualMappings(
        entries: EpgQueueEntry[]
    ): Promise<void> {
        await resolveManualEpgMappings(
            entries,
            typeof window.electron?.getEpgMappingsBatch === 'function'
                ? window.electron.getEpgMappingsBatch
                : null,
            (message) => this.logger.info(message)
        );
    }

    private async processQueue(): Promise<void> {
        this.processing = true;
        let generation = this.enqueueGeneration;

        while (this.queue.length > 0) {
            if (generation !== this.enqueueGeneration) {
                generation = this.enqueueGeneration;
                // The latest enqueue is still preparing its XMLTV previews;
                // do not consume a partially replaced queue in the meantime.
                if (this.queue.length === 0) {
                    await this.delay(this.delayMs);
                    continue;
                }
            }
            if (this.inFlight.size >= this.maxConcurrency) {
                await this.delay(this.delayMs);
                continue;
            }

            const streamId = this.queue.shift();
            if (streamId == null) {
                continue;
            }

            if (!this.visibleSet.has(streamId)) continue;
            if (!this.shouldFetch(streamId)) continue;

            const credentials = this.credentials;
            if (!credentials) break;
            this.inFlight.add(streamId);
            this.fetchEpg(credentials, streamId);

            await this.delay(this.delayMs);
        }

        this.processing = false;
    }

    private async fetchEpg(
        credentials: XtreamCredentials,
        streamId: number
    ): Promise<void> {
        const startEpoch = this.invalidationEpoch.get(streamId) ?? 0;
        const isStale = (): boolean =>
            (this.invalidationEpoch.get(streamId) ?? 0) !== startEpoch;
        // Captured before the request so the result can be told apart from
        // the offset current when it lands.
        this.retireStateOfPreviousOffset();
        const offsetMinutes = this.epgOffsetMinutes();
        const outcome = await requestEpgPreviewWindow(
            this.apiService,
            credentials,
            streamId,
            offsetMinutes,
            this.previewLimit
        );
        try {
            // A mapping change during the request invalidated this result.
            if (isStale()) {
                return;
            }

            // The setting changed while the request was on the wire, so this
            // window — or its failure — belongs to the previous provider
            // clock. The reload the change triggered skipped the stream
            // because it was in flight, so retire the request whatever its
            // outcome and fetch again if the row is still visible.
            if (offsetMinutes !== this.epgOffsetMinutes()) {
                this.supersedeForOffsetChange(streamId, startEpoch);
                return;
            }

            if ('error' in outcome) {
                this.failureTimestamps.set(streamId, Date.now());
                this.logger.error(
                    `Failed to load EPG for stream ${streamId}`,
                    outcome.error
                );
                return;
            }

            if (outcome.items.length > 0) {
                this.recordSuccess(streamId, outcome.items);
                return;
            }

            const xmltv = this.xmltvPreviewByStreamId.get(streamId);
            this.recordSuccess(streamId, xmltv ? [xmltv] : []);
        } finally {
            // Only release the in-flight marker if this request still owns it.
            // When invalidate() cleared it mid-flight, a later re-enqueue may
            // already have started a new request for the same stream; an
            // unconditional delete here would drop that request's marker and
            // let a third concurrent fetch start.
            if (!isStale()) {
                this.inFlight.delete(streamId);
            }
        }
    }

    private supersedeForOffsetChange(streamId: number, epoch: number): void {
        this.invalidationEpoch.set(streamId, epoch + 1);
        this.inFlight.delete(streamId);
        if (!this.visibleSet.has(streamId) || this.queue.includes(streamId)) {
            return;
        }
        this.queue.push(streamId);
        if (!this.processing) {
            this.processQueue();
        }
    }

    private recordSuccess(streamId: number, items: EpgItem[]): void {
        const previous = this.cache.get(streamId)?.data;
        this.cache.set(streamId, { data: items, timestamp: Date.now() });
        this.failureTimestamps.delete(streamId);

        if (previous && previous.length === 0 && items.length === 0) {
            return;
        }
        this.epgResult$.next({ streamId, items, ownerKey: this.ownerKey });
    }

    private delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    ngOnDestroy(): void {
        this.sourceSubscription.unsubscribe();
        this.epgResult$.complete();
    }
}
