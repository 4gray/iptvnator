import { epgLogger } from '../util/epg-logger';
import type { Worker } from 'worker_threads';
import type {
    ElectronBridgeSecurityErrorCode,
    ElectronBridgeTrustOptions,
} from '@iptvnator/shared/interfaces';
import {
    epgSourceClearGeneration,
    epgSourceGeneration,
} from './epg-source-generation';
import {
    EPG_CANCEL_SIGNAL_STATES,
    createEpgCancelSignal,
} from '../workers/epg-cancel-signal';
import type { EpgWorkerRuntime } from './epg-worker-runtime';
import type {
    EpgProgressDetails,
    EpgProgressStats,
    EpgProgressStatus,
    EpgWorkerService,
} from './epg-worker.service';

interface EpgWorkerMessage {
    type: string;
    error?: string;
    errorCode?: ElectronBridgeSecurityErrorCode;
    errorHost?: string;
    url?: string;
    committedPrograms?: number;
    stats?: EpgProgressStats;
}

interface FetchContext {
    importId: number;
    runtime: EpgWorkerRuntime;
    workers: Map<string, Worker>;
    fetchedUrls: Set<string>;
    loggerLabel: string;
    fetchTimeoutMs: number;
    sendProgressToRenderer: EpgWorkerService['sendProgressToRenderer'];
}

export type EpgFetchOutcome = 'completed' | 'cancelled' | 'skipped';

export interface ActiveEpgFetch {
    generation: number;
    importId: number;
    promise: Promise<EpgFetchOutcome>;
    claimCancel: () => boolean;
    cancel: () => Promise<void>;
    isCancelling: () => boolean;
    isTerminal: () => boolean;
}

/** One import's message, cancellation, timeout and exit lifecycle. */
export function runEpgFetch(
    url: string,
    options: ElectronBridgeTrustOptions,
    context: FetchContext
): ActiveEpgFetch {
    const generation = epgSourceGeneration(url);
    const clearGeneration = epgSourceClearGeneration(url);
    const cancelSignal = createEpgCancelSignal();
    const cancelView = new Int32Array(cancelSignal);
    let settled = false;
    let cancelRequested = false;
    let worker: Worker | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let rearmTimeout: () => void = () => undefined;
    let resolvePromise!: (outcome: EpgFetchOutcome) => void;

    const isExternallyRetired = () =>
        epgSourceClearGeneration(url) !== clearGeneration;

    const clearFetchTimeout = () => {
        if (timeoutId) {
            clearTimeout(timeoutId);
            timeoutId = undefined;
        }
    };

    const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearFetchTimeout();
        fn();
    };

    const emitProgress = (
        status: EpgProgressStatus,
        stats?: EpgProgressStats,
        details?: EpgProgressDetails
    ) => {
        context.sendProgressToRenderer(
            url, status, stats, undefined, undefined, undefined, undefined,
            generation, { ...details, importId: context.importId }
        );
    };

    const emitError = (
        error?: string,
        errorCode?: ElectronBridgeSecurityErrorCode,
        errorHost?: string
    ) => {
        context.sendProgressToRenderer(
            url, 'error', undefined, error, undefined, errorCode, errorHost,
            generation, { importId: context.importId }
        );
    };

    const promise = new Promise<EpgFetchOutcome>((resolve, reject) => {
        resolvePromise = resolve;
        try {
            worker = context.runtime.createEpgWorker(cancelSignal);
        } catch (error) {
            settled = true;
            epgLogger.error(
                context.loggerLabel,
                'Failed to create worker:',
                error
            );
            // The renderer already lists the source as queued; like every
            // other failure of this operation, this one becomes the row's
            // error with a Retry, the batch result alone carries no row.
            emitError(error instanceof Error ? error.message : String(error));
            reject(error);
            return;
        }

        const activeWorker = worker;
        context.workers.set(url, activeWorker);

        let lastProgressStats: EpgProgressStats = {
            totalChannels: 0,
            totalPrograms: 0,
        };
        let lastCommittedPrograms = 0;
        let savingStats: EpgProgressStats | undefined;

        const cancelIfRetired = (exited = false): boolean => {
            if (!isExternallyRetired()) return false;
            if (context.workers.get(url) === activeWorker)
                context.workers.delete(url);
            settle(() => {
                emitProgress('cancelled');
                if (exited) resolve('cancelled');
                else
                    void context.runtime
                        .terminateWorker(activeWorker, 'retired fetch')
                        .then(() => resolve('cancelled'));
            });
            return true;
        };

        const scheduleFetchTimeout = () => {
            clearFetchTimeout();
            timeoutId = setTimeout(handleFetchTimeout, context.fetchTimeoutMs);
        };
        rearmTimeout = scheduleFetchTimeout;

        const hasProgressMoved = (stats: EpgProgressStats): boolean =>
            stats.totalChannels > lastProgressStats.totalChannels ||
            stats.totalPrograms > lastProgressStats.totalPrograms;

        const recordProgress = (stats: EpgProgressStats): void => {
            lastProgressStats = {
                totalChannels: Math.max(
                    lastProgressStats.totalChannels,
                    stats.totalChannels
                ),
                totalPrograms: Math.max(
                    lastProgressStats.totalPrograms,
                    stats.totalPrograms
                ),
            };
        };

        const failAndTerminate = (
            reason: string,
            error: unknown,
            message: string | undefined,
            errorCode?: ElectronBridgeSecurityErrorCode,
            errorHost?: string
        ) => {
            emitError(message, errorCode, errorHost);
            context.workers.delete(url);
            settle(() => {
                void context.runtime
                    .terminateWorker(activeWorker, reason)
                    .then(() => reject(error));
            });
        };

        const handleFetchTimeout = () => {
            if (settled || cancelRequested || cancelIfRetired()) return;
            const errorMessage = `EPG fetch timed out after ${
                context.fetchTimeoutMs / 1000
            }s without progress`;
            epgLogger.error(context.loggerLabel, errorMessage);
            // Settle only after the worker thread is really gone: a
            // terminated-but-still-running worker can keep holding the
            // SQLite lock and block the next EPG fetch.
            failAndTerminate(
                'timed out fetch',
                new Error(errorMessage),
                errorMessage
            );
        };

        scheduleFetchTimeout();

        activeWorker.on('message', async (message: EpgWorkerMessage) => {
            if (settled || isExternallyRetired()) return;
            if (
                cancelRequested &&
                !['EPG_COMPLETE', 'EPG_CANCELLED'].includes(message.type)
            ) {
                return;
            }
            try {
                switch (message.type) {
                    case 'READY':
                        clearFetchTimeout();
                        emitProgress(
                            'loading',
                            { totalChannels: 0, totalPrograms: 0 },
                            { phase: 'parsing' }
                        );
                        await context.runtime.postDatabaseCommand(
                            activeWorker,
                            { type: 'FETCH_EPG', url, options },
                            scheduleFetchTimeout
                        );
                        break;

                    case 'EPG_MIGRATION_PROGRESS':
                        scheduleFetchTimeout();
                        break;

                    case 'EPG_PROGRESS':
                        if (message.stats) {
                            if (hasProgressMoved(message.stats)) {
                                recordProgress(message.stats);
                                scheduleFetchTimeout();
                            }
                            emitProgress('loading', message.stats, {
                                phase: 'parsing',
                            });
                        }
                        break;

                    case 'EPG_COMMIT_START':
                        savingStats = message.stats ?? lastProgressStats;
                        scheduleFetchTimeout();
                        emitProgress('loading', savingStats, {
                            phase: 'saving',
                            ...(savingStats.totalPrograms >= 10_000
                                ? { committedPrograms: 0 }
                                : {}),
                        });
                        break;

                    case 'EPG_COMMIT_PROGRESS':
                        if (
                            typeof message.committedPrograms === 'number' &&
                            message.committedPrograms > lastCommittedPrograms
                        ) {
                            savingStats =
                                message.stats ??
                                savingStats ??
                                lastProgressStats;
                            lastCommittedPrograms = message.committedPrograms;
                            scheduleFetchTimeout();
                            emitProgress('loading', savingStats, {
                                phase: 'saving',
                                committedPrograms: message.committedPrograms,
                            });
                        }
                        break;

                    case 'EPG_COMPLETE':
                        epgLogger.log(
                            context.loggerLabel,
                            'EPG parsing complete:',
                            message.stats
                        );
                        emitProgress('complete', message.stats);
                        context.fetchedUrls.add(url);
                        if (context.workers.get(url) === activeWorker) {
                            context.workers.delete(url);
                        }
                        settle(() => {
                            void context.runtime
                                .terminateWorker(
                                    activeWorker,
                                    'completed fetch'
                                )
                                .then(() => resolve('completed'));
                        });
                        break;

                    case 'EPG_CANCELLED':
                        if (context.workers.get(url) === activeWorker) {
                            context.workers.delete(url);
                        }
                        settle(() => {
                            emitProgress('cancelled');
                            void context.runtime
                                .terminateWorker(
                                    activeWorker,
                                    'cancelled fetch'
                                )
                                .then(() => resolve('cancelled'));
                        });
                        break;

                    case 'EPG_ERROR':
                        epgLogger.error(
                            context.loggerLabel,
                            'Worker error:',
                            message.error
                        );
                        failAndTerminate(
                            'failed fetch',
                            new Error(message.error || 'Unknown error'),
                            message.error,
                            message.errorCode,
                            message.errorHost
                        );
                        break;
                }
            } catch (err) {
                if (settled || cancelRequested || cancelIfRetired()) return;
                epgLogger.error(
                    context.loggerLabel,
                    'Error handling message:',
                    err
                );
                failAndTerminate(
                    'failed message handling',
                    err,
                    err instanceof Error ? err.message : String(err)
                );
            }
        });

        activeWorker.on('error', (error) => {
            if (settled || cancelRequested || cancelIfRetired()) return;
            epgLogger.error(context.loggerLabel, 'Worker error event:', error);
            failAndTerminate('errored fetch', error, error.message);
        });

        activeWorker.on('exit', (code) => {
            if (settled || cancelIfRetired(true)) return;
            if (cancelRequested) {
                if (context.workers.get(url) === activeWorker)
                    context.workers.delete(url);
                settle(() => {
                    emitProgress('cancelled');
                    resolve('cancelled');
                });
                return;
            }
            const errorMessage = `Worker exited unexpectedly (code ${code})`;
            epgLogger.error(context.loggerLabel, errorMessage);
            emitError(errorMessage);
            context.workers.delete(url);
            settle(() => reject(new Error(errorMessage)));
        });
    });

    const claimCancel = (): boolean => {
        if (settled || !worker) return false;
        const previousState = Atomics.compareExchange(
            cancelView,
            0,
            EPG_CANCEL_SIGNAL_STATES.Running,
            EPG_CANCEL_SIGNAL_STATES.CancelRequested
        );
        return previousState !== EPG_CANCEL_SIGNAL_STATES.Committing;
    };

    const cancel = async (): Promise<void> => {
        if (settled || !worker) {
            await promise.catch(() => undefined);
            return;
        }
        const activeWorker = worker;
        if (!claimCancel()) {
            await promise.catch(() => undefined);
            return;
        }
        cancelRequested = true;
        try {
            await context.runtime.stopAllWorkers([activeWorker]);
        } catch (error) {
            cancelRequested = false;
            Atomics.compareExchange(
                cancelView,
                0,
                EPG_CANCEL_SIGNAL_STATES.CancelRequested,
                EPG_CANCEL_SIGNAL_STATES.Running
            );
            if (!settled) rearmTimeout();
            throw error;
        }
        if (context.workers.get(url) === activeWorker) {
            context.workers.delete(url);
        }
        if (!settled) {
            settle(() => {
                emitProgress('cancelled');
                resolvePromise('cancelled');
            });
        }
        await promise.catch(() => undefined);
    };

    return {
        generation,
        importId: context.importId,
        promise,
        claimCancel,
        cancel,
        isCancelling: () => cancelRequested && !settled,
        isTerminal: () => settled,
    };
}
