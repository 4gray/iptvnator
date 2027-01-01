import type { Worker } from 'worker_threads';
import { epgLogger } from '../util/epg-logger';
import {
    epgSourceGeneration,
    retireAllEpgSources,
    retireEpgSource,
} from './epg-source-generation';
import type { EpgWorkerRuntime } from './epg-worker-runtime';
import type { ActiveEpgFetch } from './epg-fetch-operation';

export interface QueuedImportReservation {
    generation: number;
    importId: number;
}

export interface EpgClearContext {
    loggerLabel: string;
    runtime: EpgWorkerRuntime;
    workers: Map<string, Worker>;
    workerFetches: Map<string, ActiveEpgFetch>;
    inFlightFetches: Map<
        string,
        { generation: number; importId: number; cancelQueued: () => boolean }
    >;
    queuedBatchImportIds: Map<string, QueuedImportReservation>;
    fetchedUrls: Set<string>;
    emitCancelled: (url: string, generation: number, importId?: number) => void;
}

/** Coordinates global and per-source EPG database clear barriers. */
export class EpgClearCoordinator {
    private readonly inFlightSourceClears = new Map<string, Promise<void>>();
    private globalClear: Promise<void> | undefined;

    constructor(private readonly context: EpgClearContext) {}

    waitForGlobalClear(): Promise<void> | undefined {
        return this.globalClear;
    }

    getClearBarrier(url: string): Promise<void> | undefined {
        return this.globalClear ?? this.inFlightSourceClears.get(url);
    }

    clearEpgData(): Promise<void> {
        retireAllEpgSources();
        const clearGeneration = epgSourceGeneration('');
        this.context.fetchedUrls.clear();
        for (const key of [...this.context.queuedBatchImportIds.keys()]) {
            this.retireQueuedBatchImport(key, clearGeneration);
        }
        if (this.globalClear) return this.globalClear;
        // Snapshot existing source clears: later ones wait for this barrier.
        const sourceClears = [...this.inFlightSourceClears.values()];
        const operation = Promise.resolve().then(async () => {
            // Termination must succeed before deleting data. Keep failed workers
            // tracked so a subsequent clear can retry stopping them.
            await this.context.runtime.stopAllWorkers(
                this.context.workers.values()
            );
            await Promise.all(
                [...this.context.workerFetches.values()].map((fetch) =>
                    fetch.promise.catch(() => undefined)
                )
            );
            await Promise.all(
                sourceClears.map((clear) => clear.catch(() => undefined))
            );
            await this.context.runtime.stopAllWorkers([]);
            for (const key of [...this.context.inFlightFetches.keys()]) {
                this.retireInFlightFetch(key, clearGeneration);
            }
            for (const key of [...this.context.queuedBatchImportIds.keys()]) {
                this.retireQueuedBatchImport(key, clearGeneration);
            }
            this.context.workers.clear();
            await this.context.runtime.runClearWorker({
                timeoutLabel: 'EPG clear',
                exitLabel: 'Clear worker',
                readyMessage: { type: 'CLEAR_EPG' },
                completeWorkerLabel: 'completed clear',
                failedWorkerLabel: 'failed clear',
                erroredWorkerLabel: 'errored clear',
                onComplete: async (worker) => {
                    this.context.fetchedUrls.clear();
                    await this.context.runtime.stopAllWorkers([worker]);
                },
            });
        });
        const clear = operation.finally(() => {
            if (this.globalClear === clear) this.globalClear = undefined;
        });
        this.globalClear = clear;
        return clear;
    }

    async clearEpgDataForSource(sourceUrl: string): Promise<void> {
        const normalizedSourceUrl = sourceUrl.trim();
        if (!normalizedSourceUrl) {
            return;
        }

        retireEpgSource(normalizedSourceUrl);
        const clearGeneration = epgSourceGeneration(normalizedSourceUrl);
        this.context.fetchedUrls.delete(normalizedSourceUrl);
        this.retireQueuedBatchImport(normalizedSourceUrl, clearGeneration);
        const previous = this.inFlightSourceClears.get(normalizedSourceUrl);
        const barriers = [previous, this.globalClear].filter(
            (operation): operation is Promise<void> => !!operation
        );
        const operation = barriers.length
            ? Promise.all(
                  barriers.map((barrier) => barrier.catch(() => undefined))
              ).then(() =>
                  this.startSourceClear(normalizedSourceUrl, clearGeneration)
              )
            : this.startSourceClear(normalizedSourceUrl, clearGeneration);
        const clear = operation.finally(() => {
            if (this.inFlightSourceClears.get(normalizedSourceUrl) === clear)
                this.inFlightSourceClears.delete(normalizedSourceUrl);
        });
        this.inFlightSourceClears.set(normalizedSourceUrl, clear);
        return clear;
    }

    private async startSourceClear(
        normalizedSourceUrl: string,
        clearGeneration: number
    ): Promise<void> {
        const inFlight =
            this.context.workerFetches.get(normalizedSourceUrl)?.promise;
        const runningWorker = this.context.workers.get(normalizedSourceUrl);
        if (runningWorker) {
            await this.context.runtime.stopAllWorkers([runningWorker]);
            this.context.workers.delete(normalizedSourceUrl);
        }
        // Error/timeout handlers may already have removed the worker from the
        // lookup, but its fetch promise still owns asynchronous termination.
        if (inFlight) await inFlight.catch(() => undefined);
        this.retireInFlightFetch(normalizedSourceUrl, clearGeneration);
        this.retireQueuedBatchImport(normalizedSourceUrl, clearGeneration);

        // A settled fetch/clear can still own a failed shutdown. Recheck after
        // each wait so another termination cannot be overtaken by this writer.
        let shutdown = this.context.runtime.drainTerminations();
        while (shutdown) {
            await shutdown;
            shutdown = this.context.runtime.drainTerminations();
        }
        return this.context.runtime.runClearWorker({
            timeoutLabel: 'EPG source clear',
            exitLabel: 'Source clear worker',
            readyMessage: {
                type: 'CLEAR_EPG_SOURCE',
                sourceUrl: normalizedSourceUrl,
            },
            completeWorkerLabel: 'completed source clear',
            failedWorkerLabel: 'failed source clear',
            erroredWorkerLabel: 'errored source clear',
            onComplete: async (worker) => {
                epgLogger.log(
                    this.context.loggerLabel,
                    'EPG data cleared for source via worker'
                );
                this.context.fetchedUrls.delete(normalizedSourceUrl);
                await this.context.runtime.stopAllWorkers([worker]);
            },
        });
    }

    private retireQueuedBatchImport(
        url: string,
        clearGeneration: number
    ): void {
        const existingQueued = this.context.queuedBatchImportIds.get(url);
        if (existingQueued && existingQueued.generation < clearGeneration) {
            this.context.queuedBatchImportIds.delete(url);
            this.context.emitCancelled(
                url,
                existingQueued.generation,
                existingQueued.importId
            );
        }
    }

    private retireInFlightFetch(url: string, clearGeneration: number): void {
        const existingInFlight = this.context.inFlightFetches.get(url);
        if (existingInFlight && existingInFlight.generation < clearGeneration) {
            const cancelledQueued = existingInFlight.cancelQueued();
            this.context.inFlightFetches.delete(url);
            if (cancelledQueued) {
                this.context.emitCancelled(
                    url,
                    existingInFlight.generation,
                    existingInFlight.importId
                );
            }
        }
    }
}
