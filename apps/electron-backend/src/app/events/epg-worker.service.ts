import { epgLogger } from '../util/epg-logger';
import {
    epgSourceGeneration,
    requestEpgSource,
    retireAllEpgSources,
} from './epg-source-generation';
import { BrowserWindow } from 'electron';
import { EpgWorkerRuntime } from './epg-worker-runtime';
import {
    ActiveEpgFetch,
    EpgFetchOutcome,
    runEpgFetch,
} from './epg-fetch-operation';
import { EpgFetchQueue, type EpgImportSlot } from './epg-fetch-queue';
import {
    DENY_ALL_EPG_LOCAL_SOURCES,
    EPG_LOCAL_SOURCE_REFUSED_MESSAGE,
    EpgLocalSourceAuthorizer,
} from './epg-local-source-authorizer';
import { resolveLocalEpgSourcePath } from '../util/epg-local-source-path';
import {
    EpgClearCoordinator,
    QueuedImportReservation,
} from './epg-clear-coordinator';
import {
    EpgCancelCoordinator,
    InFlightEpgFetch,
} from './epg-cancel-coordinator';
import { Worker } from 'worker_threads';
import {
    ElectronBridgeEpgProgressPhase,
    ElectronBridgeSecurityErrorCode,
    ElectronBridgeTrustOptions,
} from '@iptvnator/shared/interfaces';

export type EpgProgressStatus =
    'queued' | 'loading' | 'complete' | 'error' | 'cancelled';

export interface EpgProgressStats {
    totalChannels: number;
    totalPrograms: number;
}

export interface EpgProgressDetails {
    phase?: ElectronBridgeEpgProgressPhase;
    committedPrograms?: number;
    importId?: number;
}

export class EpgWorkerService {
    private enabled = true;
    private suspension: Promise<void> | undefined;

    /** Retire work and drain writers; keep all committed XMLTV data intact. */
    async setEnabled(enabled: boolean): Promise<void> {
        this.enabled = enabled;
        if (!enabled && !this.suspension) {
            retireAllEpgSources();
            const imports = [...this.inFlightFetches.values()].map(
                (entry) => entry.promise
            );
            this.suspension = (async () => {
                await this.runtime.stopAllWorkers(this.workers.values());
                await Promise.all(
                    imports.map((pending) => pending.catch(() => undefined))
                );
                this.workers.clear();
                this.fetchedUrls.clear();
            })().finally(() => {
                this.suspension = undefined;
            });
        }
        await this.suspension;
    }
    private readonly fetchedUrls = new Set<string>();
    private readonly fetchQueue = new EpgFetchQueue();
    private readonly workers = new Map<string, Worker>();
    private readonly inFlightFetches = new Map<string, InFlightEpgFetch>();
    private readonly queuedBatchImportIds = new Map<
        string,
        QueuedImportReservation
    >();

    private readonly workerFetches = new Map<string, ActiveEpgFetch>();
    private readonly lastFetchOutcomes = new Map<string, EpgFetchOutcome>();

    private readonly runtime: EpgWorkerRuntime;
    private readonly clearCoordinator: EpgClearCoordinator;
    private readonly cancelCoordinator: EpgCancelCoordinator;

    waitForGlobalClear(): Promise<void> | undefined {
        return this.clearCoordinator.waitForGlobalClear();
    }

    constructor(
        private readonly loggerLabel = '[EPG Events]',
        private readonly fetchTimeoutMs = 5 * 60 * 1000
    ) {
        this.runtime = new EpgWorkerRuntime(loggerLabel, fetchTimeoutMs);
        this.clearCoordinator = new EpgClearCoordinator({
            loggerLabel,
            runtime: this.runtime,
            workers: this.workers,
            workerFetches: this.workerFetches,
            inFlightFetches: this.inFlightFetches,
            queuedBatchImportIds: this.queuedBatchImportIds,
            fetchedUrls: this.fetchedUrls,
            emitCancelled: this.emitCancelled.bind(this),
        });
        this.cancelCoordinator = new EpgCancelCoordinator({
            workerFetches: this.workerFetches,
            inFlightFetches: this.inFlightFetches,
            queuedBatchImportIds: this.queuedBatchImportIds,
            emitCancelled: this.emitCancelled.bind(this),
            emitSnapshot: (url, s) =>
                this.sendProgressToRenderer(
                    url, s.status, s.stats, undefined, s.queuePosition,
                    undefined, undefined, s.generation, s.details
                ),
        });
    }

    hasFetchedUrl(url: string): boolean { return this.fetchedUrls.has(url); }
    markFetchedUrl(url: string): void {
        if (!this.clearCoordinator.waitForGlobalClear()) this.fetchedUrls.add(url);
    }
    deleteFetchedUrl(url: string): void { this.fetchedUrls.delete(url); }

    sendProgressToRenderer(
        url: string,
        status: EpgProgressStatus,
        stats?: EpgProgressStats,
        error?: string,
        queuePosition?: number,
        errorCode?: ElectronBridgeSecurityErrorCode,
        errorHost?: string,
        generation = epgSourceGeneration(url),
        details?: EpgProgressDetails
    ): void {
        this.cancelCoordinator.recordProgress(url, status, generation, stats, queuePosition, details);
        BrowserWindow.getAllWindows().forEach((win) => {
            win.webContents.send('EPG_PROGRESS_UPDATE', {
                url,
                generation,
                status,
                ...(details?.phase ? { phase: details.phase } : {}),
                ...(typeof details?.committedPrograms === 'number'
                    ? { committedPrograms: details.committedPrograms }
                    : {}),
                ...(typeof details?.importId === 'number'
                    ? { importId: details.importId }
                    : {}),
                stats,
                error,
                queuePosition,
                errorCode,
                errorHost,
            });
        });
    }

    getSharedInFlight(url: string, generation: number): Promise<EpgFetchOutcome> | undefined {
        return this.cancelCoordinator.getSharedInFlight(url, generation);
    }
    replayInFlightProgress(url: string, generation: number): void {
        this.cancelCoordinator.replayInFlightProgress(url, generation);
    }
    registerQueuedImport(url: string, generation: number): number {
        return this.cancelCoordinator.registerQueuedImport(url, generation);
    }
    clearQueuedImport(url: string, importId: number | undefined): void {
        this.cancelCoordinator.clearQueuedImport(url, importId);
    }
    preparationWindow(url: string): Promise<void> | undefined {
        return this.fetchQueue.preparationWindow(url);
    }
    getLastFetchOutcome(url: string): EpgFetchOutcome | undefined {
        return this.lastFetchOutcomes.get(url.trim());
    }

    async fetchEpgFromUrl(
        url: string,
        options: ElectronBridgeTrustOptions = {},
        force = false
    ): Promise<void> {
        const outcome = await this.runFetchWithOutcome(url, options, force);
        const normalizedUrl = url.trim();
        if (normalizedUrl) {
            this.lastFetchOutcomes.set(normalizedUrl, outcome);
        }
    }

    private async runFetchWithOutcome(
        url: string,
        options: ElectronBridgeTrustOptions = {},
        force = false,
        capturedGeneration?: number
    ): Promise<EpgFetchOutcome> {
        if (!this.enabled) return 'skipped';
        url = url.trim();
        const generation = capturedGeneration ?? requestEpgSource(url);
        if (this.suspension) {
            await this.suspension;
            if (!this.enabled) return 'skipped';
            if (this.cancelIfRetired(url, generation)) return 'cancelled';
        }
        const clear = this.clearCoordinator.getClearBarrier(url);
        if (clear) {
            await clear.catch(() => undefined);
            if (this.cancelIfRetired(url, generation)) return 'cancelled';
            return this.runFetchWithOutcome(url, options, force, generation);
        }
        // Share the in-flight promise only for the same generation so
        // refreshing a retired/cancelled queued source starts a fresh run.
        const inFlight = this.inFlightFetches.get(url);
        if (inFlight && inFlight.generation === generation) {
            const active = this.workerFetches.get(url);
            const activeMatchesInFlight =
                active !== undefined &&
                active.generation === inFlight.generation;
            if (
                activeMatchesInFlight &&
                (active.isCancelling() || active.isTerminal())
            ) {
                await inFlight.promise.catch(() => undefined);
                if (this.cancelIfRetired(url, generation)) return 'cancelled';
                return this.runFetchWithOutcome(
                    url,
                    options,
                    force,
                    generation
                );
            }
            epgLogger.log(this.loggerLabel, 'Reusing in-flight EPG fetch');
            return inFlight.promise;
        }

        if (!force && this.fetchedUrls.has(url)) {
            epgLogger.log(
                this.loggerLabel,
                'Skipping already fetched EPG source'
            );
            this.cancelCoordinator.settleSkippedQueuedImport(url, generation);
            return 'skipped';
        }

        const importId = this.cancelCoordinator.allocateImportId(
            url,
            generation
        );
        let resolveCancelled!: (outcome: EpgFetchOutcome) => void;
        const cancelledEarly = new Promise<EpgFetchOutcome>((resolve) => {
            resolveCancelled = resolve;
        });
        let startedWorker = false;
        let cancelledQueued = false;
        const rawPromise = this.startFetch(
            url,
            options,
            generation,
            force,
            importId,
            () => {
                startedWorker = true;
            }
        );
        void rawPromise.catch(() => undefined);
        const fetchPromise = Promise.race([
            rawPromise,
            cancelledEarly,
        ]).finally(() => {
            if (this.inFlightFetches.get(url)?.promise === fetchPromise)
                this.inFlightFetches.delete(url);
        });
        this.inFlightFetches.set(url, {
            generation,
            importId,
            promise: fetchPromise,
            cancelQueued: () => {
                if (startedWorker || cancelledQueued) return false;
                cancelledQueued = true;
                resolveCancelled('cancelled');
                return true;
            },
        });
        return fetchPromise;
    }

    /**
     * Gate for local XMLTV files; `epg.events.ts` installs the persisted,
     * prompting authorizer at registration. Until then every local path is
     * refused, so a missing wiring fails closed rather than open.
     */
    localSourceAuthorizer: EpgLocalSourceAuthorizer =
        DENY_ALL_EPG_LOCAL_SOURCES;

    private emitCancelled(url: string, generation: number, importId?: number): void {
        this.sendProgressToRenderer(
            url, 'cancelled', undefined, undefined, undefined, undefined, undefined,
            generation, importId === undefined ? undefined : { importId }
        );
    }

    private emitImportError(url: string, error: string, generation: number, importId: number): void {
        this.sendProgressToRenderer(
            url, 'error', undefined, error, undefined, undefined, undefined, generation, { importId }
        );
    }

    private cancelIfRetired(url: string, generation: number, importId?: number): boolean {
        if (generation === epgSourceGeneration(url)) return false;
        this.emitCancelled(url, generation, importId);
        return true;
    }

    private async startFetch(
        url: string,
        options: ElectronBridgeTrustOptions,
        generation: number,
        force: boolean,
        importId: number,
        onWorkerStart: () => void
    ): Promise<EpgFetchOutcome> {
        const { allowLocalFile: _rendererFlag, ...trustOptions } =
            options as ElectronBridgeTrustOptions & { allowLocalFile?: unknown };
        let workerOptions: ElectronBridgeTrustOptions & { allowLocalFile?: boolean } =
            trustOptions;
        const localPath = resolveLocalEpgSourcePath(url);
        if (localPath) {
            let allowed: boolean;
            try {
                allowed = await this.localSourceAuthorizer.ensureAllowed(localPath);
            } catch (error) {
                if (this.cancelIfRetired(url, generation, importId)) return 'cancelled';
                this.emitImportError(
                    url,
                    error instanceof Error ? error.message : String(error),
                    generation,
                    importId
                );
                throw error;
            }
            if (this.cancelIfRetired(url, generation, importId)) return 'cancelled';
            if (!allowed) {
                epgLogger.log(this.loggerLabel, 'Local EPG file was not allowed by the user');
                this.emitImportError(url, EPG_LOCAL_SOURCE_REFUSED_MESSAGE, generation, importId);
                throw new Error(EPG_LOCAL_SOURCE_REFUSED_MESSAGE);
            }
            workerOptions = { ...trustOptions, allowLocalFile: true };
        }
        return this.fetchQueue.run(
            (slot) =>
                this.startWorkerFetch(
                    url,
                    workerOptions,
                    generation,
                    force,
                    importId,
                    onWorkerStart,
                    slot
                ),
            url
        );
    }

    private async startWorkerFetch(
        url: string,
        workerOptions: ElectronBridgeTrustOptions,
        generation: number,
        force: boolean,
        importId: number,
        onWorkerStart: () => void,
        slot: EpgImportSlot
    ): Promise<EpgFetchOutcome> {
        if (this.cancelIfRetired(url, generation, importId)) return 'cancelled';
        let shutdown = this.runtime.drainTerminations();
        while (shutdown) {
            try {
                await shutdown;
            } catch (error) {
                if (this.cancelIfRetired(url, generation, importId)) return 'cancelled';
                this.emitImportError(
                    url,
                    error instanceof Error ? error.message : String(error),
                    generation,
                    importId
                );
                throw error;
            }
            if (this.cancelIfRetired(url, generation, importId)) return 'cancelled';
            shutdown = this.runtime.drainTerminations();
        }
        if (force) this.fetchedUrls.delete(url);
        onWorkerStart();
        const activeFetch = runEpgFetch(url, workerOptions, {
            importId,
            slot,
            runtime: this.runtime,
            workers: this.workers,
            fetchedUrls: this.fetchedUrls,
            loggerLabel: this.loggerLabel,
            fetchTimeoutMs: this.fetchTimeoutMs,
            sendProgressToRenderer: this.sendProgressToRenderer.bind(this),
        });
        const trackedPromise = activeFetch.promise.finally(() => {
            if (this.workerFetches.get(url)?.promise === trackedPromise)
                this.workerFetches.delete(url);
        });
        this.workerFetches.set(url, { ...activeFetch, promise: trackedPromise });
        return trackedPromise;
    }

    /** Cancel an active or queued EPG import without clearing saved data. */
    cancelFetch(url: string, importId?: number): Promise<void> {
        return this.cancelCoordinator.cancelFetch(url, importId);
    }

    clearEpgData(): Promise<void> {
        return this.clearCoordinator.clearEpgData();
    }

    clearEpgDataForSource(sourceUrl: string): Promise<void> {
        return this.clearCoordinator.clearEpgDataForSource(sourceUrl);
    }
}

export const epgWorkerService = new EpgWorkerService();
