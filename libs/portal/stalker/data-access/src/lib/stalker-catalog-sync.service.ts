import { Injectable, computed, inject, signal } from '@angular/core';
import { createLogger } from '@iptvnator/portal/shared/util';
import { DataService } from '@iptvnator/services';
import {
    createPortalRequestError,
    readPortalRequestFailure,
    STALKER_CATALOG_TYPES,
    type PlaylistMeta,
    type StalkerCatalogPageWrite,
    type StalkerCatalogStatus,
    type StalkerCatalogType,
    type StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import {
    crawlStalkerCatalog,
    type StalkerCatalogCrawlOptions,
} from './stalker-catalog-crawl';
import {
    isStalkerCatalogRefusal,
    stalkerCatalogPageRequest,
    parseStalkerCatalogPage,
    stalkerCatalogRowId,
    toStalkerCatalogItem,
    type StalkerCatalogResponse,
    type StalkerCatalogWireRow,
} from './stalker-catalog-page';
import { createStalkerCatalogQuickRefresh } from './stalker-catalog-quick-refresh';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { isStalkerAuthorizationFailure } from './stalker-response-classification';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerRequestDeps, executeStalkerRequest } from './stores/utils';

export interface StalkerCatalogSyncSnapshot {
    /** Empty while the source has no local copy. */
    types: StalkerCatalogTypeState[];
    /** The type a crawl is reading right now, if one runs for this source. */
    activeType: StalkerCatalogType | null;
}

/** Statuses a later visit continues without being asked. */
const RESUMABLE: readonly StalkerCatalogStatus[] = ['queued', 'running'];

/**
 * Keeps an opt-in local copy of a Stalker portal's movie and series catalog
 * (Electron only). Browsing and playback stay on the network; the copy is
 * what search, sorting and library features can later read in full.
 *
 * One source and one page at a time, slowly: see `crawlStalkerCatalog` for
 * why. Every stored page also stores the position after it, so a crawl that
 * the app's exit interrupts is continued on the next visit to the source.
 */
@Injectable({ providedIn: 'root' })
export class StalkerCatalogSyncService {
    private readonly logger = createLogger('StalkerCatalogSync');
    private readonly portalRepair = inject(StalkerPortalRepairService);
    /**
     * A completed repair is honoured, but the crawl never starts one: a
     * repair probes the portal with several requests, which is the opposite
     * of stopping at the first refusal. The session's single re-handshake
     * for an expired token stays; a long crawl outlives its token.
     */
    private readonly requestDeps: StalkerRequestDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: {
            waitForPendingRepair: (playlistId) =>
                this.portalRepair.waitForPendingRepair(playlistId),
            applyOverride: (playlist) =>
                this.portalRepair.applyOverride(playlist),
            shouldAttemptRepair: () => false,
            repairPortal: async () => null,
        },
    };
    private readonly snapshots = signal<
        Readonly<Record<string, StalkerCatalogSyncSnapshot>>
    >({});
    private readonly queue: PlaylistMeta[] = [];
    private active: { playlistId: string; controller: AbortController } | null =
        null;
    /** Starts still writing their first state: not queued yet, stoppable. */
    private readonly starting = new Map<
        string,
        { cancelled: boolean; removed: boolean }
    >();
    private writes: Promise<void> = Promise.resolve();
    /** Test seam: the pauses between pages. */
    pacing: Pick<
        StalkerCatalogCrawlOptions<StalkerCatalogWireRow>,
        'delayMs' | 'jitterMs' | 'retryDelayMs' | 'wait'
    > = {};

    /** The source whose catalog is being read, if any. */
    readonly activePlaylistId = computed(
        () =>
            Object.entries(this.snapshots()).find(
                ([, snapshot]) => snapshot.activeType !== null
            )?.[0] ?? null
    );

    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.dbSaveStalkerCatalogPage === 'function'
        );
    }

    /** `null` until the stored state of this source has been read. */
    snapshot(playlistId: string): StalkerCatalogSyncSnapshot | null {
        return this.snapshots()[playlistId] ?? null;
    }

    /** Reads the stored state and continues a crawl that was interrupted. */
    async open(
        playlist: PlaylistMeta,
        mayResume: () => boolean = () => true
    ): Promise<void> {
        if (!this.isAvailable || !playlist?._id) {
            return;
        }
        if (!this.snapshot(playlist._id)) {
            await this.reload(playlist._id);
        }
        const types = this.snapshot(playlist._id)?.types ?? [];
        // Asked again after the read: the caller may have been switched off
        // while the stored state was loading.
        if (
            mayResume() &&
            types.some((state) => RESUMABLE.includes(state.status))
        ) {
            this.enqueue(playlist);
        }
    }

    /**
     * Starts, continues or (for a finished copy) refreshes the local copy.
     * A refresh is a new full pass: titles it does not meet are removed when
     * it ends, never before.
     */
    async start(playlist: PlaylistMeta): Promise<void> {
        if (!this.isAvailable || !playlist?._id) {
            return;
        }
        const playlistId = playlist._id;
        if (this.starting.has(playlistId)) {
            return;
        }
        const pending = { cancelled: false, removed: false };
        this.starting.set(playlistId, pending);
        try {
            await this.prepareStart(playlistId);
        } finally {
            this.starting.delete(playlistId);
        }
        if (pending.removed) {
            // Removed while preparing: the state written meanwhile goes too.
            await this.clear(playlistId);
            return;
        }
        if (pending.cancelled) {
            // Stopped (or the experiment switched off) while preparing.
            await this.rest(playlistId);
            return;
        }
        this.enqueue(playlist);
    }

    private async prepareStart(playlistId: string): Promise<void> {
        if (!this.snapshot(playlistId)) {
            await this.reload(playlistId);
        }
        const known = this.snapshot(playlistId)?.types ?? [];
        const isRefresh =
            known.length === STALKER_CATALOG_TYPES.length &&
            known.every((state) => state.status === 'complete');
        for (const type of STALKER_CATALOG_TYPES) {
            const state = known.find((candidate) => candidate.type === type);
            if (state?.status === 'complete' && !isRefresh) {
                continue;
            }
            await this.save(playlistId, {
                type,
                status: 'queued',
                run: (state?.run ?? 0) + (isRefresh || !state ? 1 : 0),
                nextPage: isRefresh ? 1 : (state?.nextPage ?? 1),
                total: null,
                items: [],
            });
        }
        await this.reload(playlistId);
    }

    /** Stops the crawl of this source; `start` continues it later. */
    async stop(playlistId: string): Promise<void> {
        const pending = this.starting.get(playlistId);
        if (pending) {
            pending.cancelled = true;
        }
        this.dequeue(playlistId);
        const wasActive = this.active?.playlistId === playlistId;
        if (wasActive) {
            this.active?.controller.abort();
        }
        await this.rest(playlistId);
    }

    /** Stops every running and waiting crawl; the stored copies stay. */
    async stopAll(): Promise<void> {
        const playlistIds = [
            ...this.starting.keys(),
            ...this.queue.map((playlist) => playlist._id),
            ...(this.active ? [this.active.playlistId] : []),
        ];
        for (const playlistId of new Set(playlistIds)) {
            await this.stop(playlistId);
        }
    }

    /** Drops the local copy: the source is read from the network only. */
    async remove(playlistId: string): Promise<void> {
        const pending = this.starting.get(playlistId);
        if (pending) {
            pending.removed = true;
        }
        this.dequeue(playlistId);
        if (this.active?.playlistId === playlistId) {
            this.active.controller.abort();
        }
        await this.clear(playlistId);
    }

    private async clear(playlistId: string): Promise<void> {
        if (this.isAvailable) {
            await window.electron.dbClearStalkerCatalog(playlistId);
        }
        await this.reload(playlistId);
    }

    private enqueue(playlist: PlaylistMeta): void {
        const playlistId = playlist._id;
        // A crawl that was just stopped may still wait for its last
        // request; Continue pressed meanwhile must run once it has ended.
        const isRunning =
            this.active?.playlistId === playlistId &&
            !this.active.controller.signal.aborted;
        if (
            isRunning ||
            this.queue.some((queued) => queued._id === playlistId)
        ) {
            return;
        }
        this.queue.push(playlist);
        void this.drain();
    }

    private dequeue(playlistId: string): void {
        const index = this.queue.findIndex(
            (queued) => queued._id === playlistId
        );
        if (index >= 0) {
            this.queue.splice(index, 1);
        }
    }

    /** One source at a time, in the order they were asked for. */
    private async drain(): Promise<void> {
        while (!this.active && this.queue.length > 0) {
            const playlist = this.queue.shift() as PlaylistMeta;
            const controller = new AbortController();
            this.active = { playlistId: playlist._id, controller };
            try {
                await this.crawlSource(playlist, controller.signal);
            } catch (error) {
                this.logger.warn('Stalker catalog sync failed', error);
            } finally {
                this.active = null;
                this.patch(playlist._id, { activeType: null });
            }
        }
    }

    private async crawlSource(
        playlist: PlaylistMeta,
        signal: AbortSignal
    ): Promise<void> {
        for (const type of STALKER_CATALOG_TYPES) {
            const state = this.snapshot(playlist._id)?.types.find(
                (candidate) => candidate.type === type
            );
            if (!state || !RESUMABLE.includes(state.status)) {
                continue;
            }
            const finished = await this.crawlType(playlist, state, signal);
            if (!finished) {
                // A refusal concerns the portal, not one content type: the
                // rest must wait for the user too, not for the next visit.
                if (!signal.aborted) {
                    await this.rest(playlist._id);
                }
                return;
            }
        }
    }

    /** Parks every type a crawl would still continue by itself. */
    private async rest(playlistId: string): Promise<void> {
        // A page that is still being written moves the position: park the
        // types at what was committed, never at the page before it.
        await this.writes;
        await this.reload(playlistId);
        for (const state of this.snapshot(playlistId)?.types ?? []) {
            if (RESUMABLE.includes(state.status)) {
                await this.save(playlistId, {
                    type: state.type,
                    status: 'stopped',
                    run: state.run,
                    nextPage: state.nextPage,
                    total: state.total,
                    items: [],
                });
            }
        }
        await this.reload(playlistId);
    }

    /** Reads one content type to its end; false when the crawl must stop. */
    private async crawlType(
        playlist: PlaylistMeta,
        state: StalkerCatalogTypeState,
        signal: AbortSignal
    ): Promise<boolean> {
        const playlistId = playlist._id;
        const { type, run } = state;
        this.patch(playlistId, { activeType: type });
        const quick = createStalkerCatalogQuickRefresh(state);
        let caughtUp = false;
        const result = await crawlStalkerCatalog<StalkerCatalogWireRow>({
            ...this.pacing,
            signal,
            startPage: state.nextPage,
            alreadyLoaded: state.loaded,
            isRefusal: isStalkerCatalogRefusal,
            rowId: stalkerCatalogRowId,
            fetchPage: (page) => this.fetchPage(playlist, type, page),
            onPage: async (rows, progress) => {
                // A page that arrives after Stop or Remove must not be
                // written behind the state the user has just chosen.
                signal.throwIfAborted();
                const known = await this.save(playlistId, {
                    type,
                    status: 'running',
                    run,
                    nextPage: progress.page + 1,
                    total: progress.total,
                    items: rows.map(toStalkerCatalogItem),
                });
                this.patchType(playlistId, type, {
                    status: 'running',
                    nextPage: progress.page + 1,
                    loaded: progress.loaded,
                    total: progress.total ?? state.total,
                });
                const answer = quick?.afterPage(rows.length, known, progress);
                caughtUp = answer === 'stop';
                return answer;
            },
        });
        if (signal.aborted) {
            // Stopped or removed by the user, who has written the outcome.
            return false;
        }
        // An abort that is not ours (a cancelled request) is a failed page:
        // leaving it "running" would show a sync that nothing performs.
        const status = result.status === 'aborted' ? 'failed' : result.status;
        await this.save(playlistId, {
            type,
            status,
            run,
            nextPage: status === 'complete' ? 1 : result.nextPage,
            total: result.total,
            items: [],
            // A refresh that reached the copy has not looked for removals.
            ...(caughtUp && status === 'complete' ? { keepUnseen: true } : {}),
        });
        await this.reload(playlistId, type);
        return status === 'complete';
    }

    private async fetchPage(
        playlist: PlaylistMeta,
        type: StalkerCatalogType,
        page: number
    ) {
        const response = await executeStalkerRequest<StalkerCatalogResponse>(
            this.requestDeps,
            playlist,
            stalkerCatalogPageRequest(type, page),
            { silent: true }
        );
        if (isStalkerAuthorizationFailure(response)) {
            throw response;
        }
        const transportFailure = readPortalRequestFailure(response);
        if (transportFailure) {
            throw createPortalRequestError(transportFailure, 'stalker');
        }
        return parseStalkerCatalogPage(response);
    }

    /** Resolves with how many of the page's titles the copy already held. */
    private async save(
        playlistId: string,
        page: StalkerCatalogPageWrite
    ): Promise<number> {
        const write = window.electron.dbSaveStalkerCatalogPage(
            playlistId,
            page
        );
        const settled = write.then(
            () => undefined,
            () => undefined
        );
        this.writes = this.writes.then(() => settled);
        const result = await write;
        if (result?.success !== true) {
            throw new Error('The Stalker catalog page was not stored.');
        }
        return result.known ?? 0;
    }

    /** Publishes the stored state, keeping the type that is being read. */
    private async reload(
        playlistId: string,
        activeType: StalkerCatalogType | null = null
    ): Promise<void> {
        const types = this.isAvailable
            ? ((await window.electron.dbGetStalkerCatalogState(playlistId)) ??
              [])
            : [];
        this.snapshots.update((all) => ({
            ...all,
            [playlistId]: {
                types,
                activeType:
                    this.active?.playlistId === playlistId ? activeType : null,
            },
        }));
    }

    private patch(
        playlistId: string,
        change: Partial<StalkerCatalogSyncSnapshot>
    ): void {
        const current = this.snapshot(playlistId);
        if (current) {
            this.snapshots.update((all) => ({
                ...all,
                [playlistId]: { ...current, ...change },
            }));
        }
    }

    private patchType(
        playlistId: string,
        type: StalkerCatalogType,
        change: Partial<StalkerCatalogTypeState>
    ): void {
        const current = this.snapshot(playlistId);
        if (current) {
            this.patch(playlistId, {
                types: current.types.map((state) =>
                    state.type === type ? { ...state, ...change } : state
                ),
            });
        }
    }
}
