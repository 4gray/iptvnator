import { epgLogger } from '../util/epg-logger';
import { EpgFetchQueue } from './epg-fetch-queue';
import { app } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { Worker } from 'worker_threads';
import { resolveWorkerRuntimeBootstrap } from '../workers/worker-runtime-paths';
import { readProxyMode, readResolvedProxy } from '../services/proxy-config';

interface ClearWorkerMessage {
    type: 'CLEAR_EPG' | 'CLEAR_EPG_SOURCE';
    sourceUrl?: string;
}

/** Worker bootstrap, shutdown and one-shot cache-clear protocol. */
export class EpgWorkerRuntime {
    private readonly databaseOpen = new EpgFetchQueue();
    private readonly releaseDatabase = new WeakMap<Worker, () => void>();
    private readonly terminations = new Map<Worker, Promise<void>>();
    private readonly unterminatedWorkers = new Set<Worker>();

    /** Clear-all must also drain failed imports whose lookup was removed. */
    async stopAllWorkers(workers: Iterable<Worker>): Promise<void> {
        await Promise.all(
            [...new Set([...workers, ...this.unterminatedWorkers])].map(
                (worker) => this.requestTermination(worker)
            )
        );
    }

    /** No replacement writer may overtake a pending or failed shutdown. */
    drainTerminations(): Promise<void> | undefined {
        return this.unterminatedWorkers.size
            ? this.stopAllWorkers([])
            : undefined;
    }

    private requestTermination(worker: Worker): Promise<void> {
        const pending = this.terminations.get(worker);
        if (pending) return pending;
        this.unterminatedWorkers.add(worker);
        const operation = (async () => {
            await worker.terminate();
            this.unterminatedWorkers.delete(worker);
        })().finally(() => {
            this.terminations.delete(worker);
            // Failed termination need not emit exit. Wake the next waiter
            // so it can check the shutdown barrier before sending anything.
            this.releaseDatabase.get(worker)?.();
        });
        this.terminations.set(worker, operation);
        return operation;
    }

    constructor(
        private readonly loggerLabel: string,
        private readonly fetchTimeoutMs: number
    ) {}

    // A prepared import has already opened its database. Rejoin the same
    // admission queue before granting it the writer, behind any active clear.
    withDatabaseAccess(operation: () => void | Promise<void>): Promise<void> {
        return this.databaseOpen.run(async () => {
            let shutdown = this.drainTerminations();
            while (shutdown) {
                await shutdown;
                shutdown = this.drainTerminations();
            }
            return operation();
        });
    }

    // A source clear can discard a pending copy. Serialize only the handoff
    // with clears, releasing the slot before network and parsing work starts.
    postDatabaseCommand(
        worker: Worker,
        message: object,
        armTimeout: () => void
    ): Promise<void> {
        return this.withDatabaseAccess(() => {
            return new Promise<void>((resolve, reject) => {
                if (worker.threadId === -1) return resolve();
                const release = () => {
                    this.releaseDatabase.delete(worker);
                    worker.off('message', onMessage);
                    worker.off('exit', release);
                    resolve();
                };
                const onMessage = ({ type }: { type: string }) => {
                    if (type !== 'EPG_MIGRATION_PROGRESS') release();
                };
                this.releaseDatabase.set(worker, release);
                worker.on('message', onMessage);
                worker.once('exit', release);
                try {
                    armTimeout();
                    worker.postMessage(message);
                } catch (error) {
                    reject(error);
                    release();
                }
            });
        });
    }

    runClearWorker(options: {
        timeoutLabel: string;
        exitLabel: string;
        readyMessage: ClearWorkerMessage;
        completeWorkerLabel: string;
        failedWorkerLabel: string;
        erroredWorkerLabel: string;
        onComplete: (worker: Worker) => Promise<void>;
    }): Promise<void> {
        return new Promise((resolve, reject) => {
            let worker: Worker;
            try {
                worker = this.createEpgWorker();
            } catch (error) {
                epgLogger.error(
                    this.loggerLabel,
                    'Failed to create worker for clear:',
                    error
                );
                reject(error);
                return;
            }

            let settled = false;
            const settle = (fn: () => void) => {
                if (settled) return;
                settled = true;
                clearTimeout(timeoutId);
                fn();
            };

            const onTimeout = () => {
                const errorMessage = `${options.timeoutLabel} timed out after ${
                    this.fetchTimeoutMs / 1000
                }s`;
                epgLogger.error(this.loggerLabel, errorMessage);
                settle(() => {
                    void this.terminateWorker(
                        worker,
                        `timed out ${options.timeoutLabel}`
                    ).then(() => reject(new Error(errorMessage)));
                });
            };
            let timeoutId = setTimeout(onTimeout, this.fetchTimeoutMs);

            worker.on(
                'message',
                (message: { type: string; error?: string }) => {
                    if (message.type === 'READY') {
                        clearTimeout(timeoutId);
                        void this.postDatabaseCommand(
                            worker,
                            options.readyMessage,
                            () => {
                                clearTimeout(timeoutId);
                                timeoutId = setTimeout(
                                    onTimeout,
                                    this.fetchTimeoutMs
                                );
                            }
                        ).catch((error) =>
                            settle(() => {
                                void this.terminateWorker(
                                    worker,
                                    options.failedWorkerLabel
                                ).then(() => reject(error));
                            })
                        );
                    } else if (message.type === 'CLEAR_COMPLETE') {
                        settle(() => {
                            void options
                                .onComplete(worker)
                                .then(() => resolve(), reject);
                        });
                    } else if (message.type === 'EPG_ERROR') {
                        epgLogger.error(
                            this.loggerLabel,
                            'Worker clear error:',
                            message.error
                        );
                        settle(() => {
                            void this.terminateWorker(
                                worker,
                                options.failedWorkerLabel
                            ).then(() =>
                                reject(
                                    new Error(message.error || 'Clear failed')
                                )
                            );
                        });
                    }
                }
            );

            worker.on('error', (error) => {
                epgLogger.error(
                    this.loggerLabel,
                    'Worker error during clear:',
                    error
                );
                settle(() => {
                    void this.terminateWorker(
                        worker,
                        options.erroredWorkerLabel
                    ).then(() => reject(error));
                });
            });

            worker.on('exit', (code) => {
                if (settled) return;
                const errorMessage = `${options.exitLabel} exited unexpectedly (code ${code})`;
                epgLogger.error(this.loggerLabel, errorMessage);
                settle(() => reject(new Error(errorMessage)));
            });
        });
    }

    /**
     * Awaits worker shutdown so callers can sequence work (e.g. the next DB
     * access) after the thread has really exited. Termination failures are
     * logged here but retained for the next strict clear-all shutdown barrier.
     */
    async terminateWorker(worker: Worker, context: string): Promise<void> {
        try {
            await this.requestTermination(worker);
        } catch (error) {
            epgLogger.error(
                this.loggerLabel,
                `Failed to terminate ${context} worker:`,
                error
            );
        }
    }

    createEpgWorker(cancelSignal?: SharedArrayBuffer): Worker {
        const bootstrap = resolveWorkerRuntimeBootstrap({
            isPackaged: app.isPackaged,
            workerFilename: 'epg-parser.worker.js',
            developmentWorkerDir: path.join(__dirname, 'workers'),
            resourcesPath: (
                process as NodeJS.Process & { resourcesPath?: string }
            ).resourcesPath,
            appPath: app.getAppPath(),
        });

        const workerURL = pathToFileURL(bootstrap.workerPath);
        return new Worker(workerURL, {
            resourceLimits: {
                maxOldGenerationSizeMb: 4096,
                // Most XML objects live only until the next batch flush.
                maxYoungGenerationSizeMb:
                    process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] === '1'
                        ? 512
                        : 16,
            },
            workerData: {
                nativeModuleSearchPaths: bootstrap.nativeModuleSearchPaths,
                ...(cancelSignal ? { cancelSignal } : {}),
                // The worker cannot reach the proxy store, so hand it the
                // resolved proxy and the mode at spawn (issue #153). The mode
                // lets `off` force direct instead of falling through to the
                // environment proxy, matching the playlist worker (point 6).
                manualProxy: readResolvedProxy() ?? undefined,
                proxyMode: readProxyMode(),
            },
        });
    }
}
