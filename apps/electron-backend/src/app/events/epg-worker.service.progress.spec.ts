/**
 * Fetch-timeout and renderer progress-reporting coverage for EpgWorkerService.
 * Worker lifecycle and deduplication live in `epg-worker.service.spec.ts`.
 */
const mockWorkerInstances: any[] = [];
const mockGetAllWindows = jest.fn((): any[] => []);
const mockResolveWorkerRuntimeBootstrap = jest.fn();

jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        getAppPath: () => '/mock/app.asar',
    },
    BrowserWindow: {
        getAllWindows: () => mockGetAllWindows(),
    },
}));

jest.mock('worker_threads', () => {
    const { EventEmitter } = require('events');

    class MockWorker extends EventEmitter {
        postMessage = jest.fn();
        terminate = jest.fn().mockResolvedValue(0);
        workerData: unknown;
        constructor(_url?: unknown, options?: { workerData?: unknown }) {
            super();
            this.workerData = options?.workerData;
        }
    }

    return {
        Worker: jest
            .fn()
            .mockImplementation(
                (workerUrl?: unknown, options?: { workerData?: unknown }) => {
                    const worker = new MockWorker(workerUrl, options);
                    mockWorkerInstances.push(worker);
                    return worker;
                }
            ),
    };
});

jest.mock('../workers/worker-runtime-paths', () => ({
    resolveWorkerRuntimeBootstrap: (...args: unknown[]) =>
        mockResolveWorkerRuntimeBootstrap(...args),
}));

import { EpgWorkerService } from './epg-worker.service';

describe('EpgWorkerService timeout and progress reporting', () => {
    let consoleLogSpy: jest.SpyInstance;
    let consoleErrorSpy: jest.SpyInstance;

    const url = 'https://example.com/guide.xml';

    beforeEach(() => {
        jest.clearAllMocks();
        mockWorkerInstances.length = 0;
        mockGetAllWindows.mockReturnValue([]);
        consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        mockResolveWorkerRuntimeBootstrap.mockReturnValue({
            workerPath: '/mock/workers/epg-parser.worker.js',
            workerPathCandidates: ['/mock/workers/epg-parser.worker.js'],
            nativeModuleSearchPaths: [
                '/mock/resources/app.asar.unpacked/node_modules',
            ],
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        consoleLogSpy.mockRestore();
        consoleErrorSpy.mockRestore();
    });

    async function flushPromises(): Promise<void> {
        await new Promise((resolve) => setImmediate(resolve));
    }

    function createRendererWindow() {
        return { webContents: { send: jest.fn() } };
    }

    describe('fetch timeout', () => {
        it('rejects when the fetch times out without progress', async () => {
            jest.useFakeTimers();
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 50);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            jest.advanceTimersByTime(50);

            await expect(fetchPromise).rejects.toThrow(
                'EPG fetch timed out after'
            );
            expect(worker.terminate).toHaveBeenCalledTimes(1);
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url,
                    status: 'error',
                    error: expect.stringContaining('timed out'),
                })
            );
        });

        it('ignores a late worker message after the timeout has settled', async () => {
            jest.useFakeTimers();

            const service = new EpgWorkerService('[Test EPG]', 50);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            jest.advanceTimersByTime(50);
            await expect(fetchPromise).rejects.toThrow(
                'EPG fetch timed out after'
            );

            // A completion racing in after the timeout must not re-settle the
            // promise or terminate the worker a second time.
            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            expect(worker.terminate).toHaveBeenCalledTimes(1);
            await expect(fetchPromise).rejects.toThrow(
                'EPG fetch timed out after'
            );
        });

        it('keeps the watchdog alive through migration without counting copied rows', async () => {
            jest.useFakeTimers();
            const service = new EpgWorkerService('[Test EPG]', 100);
            const progress = jest.spyOn(service, 'sendProgressToRenderer');
            const fetch = service.fetchEpgFromUrl(url);
            const outcome = fetch.catch((e: Error) => e.message);
            const worker = mockWorkerInstances[0];
            worker.emit('message', { type: 'READY' });
            progress.mockClear();
            jest.advanceTimersByTime(60);
            worker.emit('message', { type: 'EPG_MIGRATION_PROGRESS' });
            jest.advanceTimersByTime(60);
            expect(worker.terminate).not.toHaveBeenCalled();
            expect(progress).not.toHaveBeenCalled();
            jest.advanceTimersByTime(60);
            await expect(outcome).resolves.toContain('timed out');
        });

        it('reschedules the timeout only when progress moves forward', async () => {
            jest.useFakeTimers();

            const service = new EpgWorkerService('[Test EPG]', 100);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const fetchOutcome = fetchPromise.then(
                () => 'resolved' as const,
                (error: Error) => error.message
            );
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });

            jest.advanceTimersByTime(60);
            worker.emit('message', {
                type: 'EPG_PROGRESS',
                stats: { totalChannels: 10, totalPrograms: 100 },
            });

            // Moving progress rescheduled the timeout, so 60ms later the
            // fetch is still alive even though 120ms passed overall.
            jest.advanceTimersByTime(60);
            expect(worker.terminate).not.toHaveBeenCalled();

            // Stalled progress (same stats) must not reschedule the timeout.
            worker.emit('message', {
                type: 'EPG_PROGRESS',
                stats: { totalChannels: 10, totalPrograms: 100 },
            });
            jest.advanceTimersByTime(60);

            await expect(fetchOutcome).resolves.toContain('timed out');
            expect(worker.terminate).toHaveBeenCalledTimes(1);
        });

        it('reschedules the timeout while SQLite commit progress advances', async () => {
            jest.useFakeTimers();

            const service = new EpgWorkerService('[Test EPG]', 100);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            jest.advanceTimersByTime(60);
            worker.emit('message', {
                type: 'EPG_COMMIT_PROGRESS',
                committedPrograms: 10000,
            });
            jest.advanceTimersByTime(60);
            expect(worker.terminate).not.toHaveBeenCalled();

            worker.emit('message', {
                type: 'EPG_COMMIT_PROGRESS',
                committedPrograms: 20000,
            });
            jest.advanceTimersByTime(60);
            expect(worker.terminate).not.toHaveBeenCalled();

            // Non-advancing commit progress must not reset the watchdog.
            worker.emit('message', {
                type: 'EPG_COMMIT_PROGRESS',
                committedPrograms: 20000,
            });
            jest.advanceTimersByTime(60);

            await expect(fetchPromise).rejects.toThrow('timed out');
            expect(worker.terminate).toHaveBeenCalledTimes(1);
        });
    });

    describe('progress reporting', () => {
        it('broadcasts progress updates to every renderer window', async () => {
            const windows = [createRendererWindow(), createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            worker.emit('message', {
                type: 'EPG_PROGRESS',
                stats: { totalChannels: 5, totalPrograms: 50 },
            });
            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 5, totalPrograms: 55 },
            });
            await fetchPromise;

            for (const win of windows) {
                const statuses = win.webContents.send.mock.calls.map(
                    ([channel, payload]: [string, { status: string }]) => {
                        expect(channel).toBe('EPG_PROGRESS_UPDATE');
                        return payload.status;
                    }
                );
                expect(statuses).toEqual(['loading', 'loading', 'complete']);
            }

            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url,
                    status: 'complete',
                    stats: { totalChannels: 5, totalPrograms: 55 },
                })
            );
        });

        it('forwards EPG_ERROR metadata to the renderer and rejects', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            worker.emit('message', {
                type: 'EPG_ERROR',
                error: 'untrusted host',
                errorCode: 'UNTRUSTED_HOST',
                errorHost: 'example.com',
            });

            await expect(fetchPromise).rejects.toThrow('untrusted host');
            await flushPromises();
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url,
                    status: 'error',
                    error: 'untrusted host',
                    errorCode: 'UNTRUSTED_HOST',
                    errorHost: 'example.com',
                })
            );
            expect(service.hasFetchedUrl(url)).toBe(false);
        });

        it('reports parsing and saving phases with committed program counts', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];

            worker.emit('message', { type: 'READY' });
            worker.emit('message', {
                type: 'EPG_PROGRESS',
                stats: { totalChannels: 12, totalPrograms: 25000 },
            });
            worker.emit('message', {
                type: 'EPG_COMMIT_START',
                stats: { totalChannels: 12, totalPrograms: 18000 },
            });
            worker.emit('message', {
                type: 'EPG_COMMIT_PROGRESS',
                committedPrograms: 10000,
                stats: { totalChannels: 12, totalPrograms: 18000 },
            });
            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 12, totalPrograms: 18000 },
            });
            await fetchPromise;

            const payloads = windows[0].webContents.send.mock.calls.map(
                ([, payload]: [string, Record<string, unknown>]) => payload
            );
            expect(payloads).toEqual([
                expect.objectContaining({
                    status: 'loading',
                    phase: 'parsing',
                    stats: { totalChannels: 0, totalPrograms: 0 },
                }),
                expect.objectContaining({
                    status: 'loading',
                    phase: 'parsing',
                    stats: { totalChannels: 12, totalPrograms: 25000 },
                }),
                expect.objectContaining({
                    status: 'loading',
                    phase: 'saving',
                    committedPrograms: 0,
                    stats: { totalChannels: 12, totalPrograms: 18000 },
                }),
                expect.objectContaining({
                    status: 'loading',
                    phase: 'saving',
                    committedPrograms: 10000,
                    stats: { totalChannels: 12, totalPrograms: 18000 },
                }),
                expect.objectContaining({
                    status: 'complete',
                    stats: { totalChannels: 12, totalPrograms: 18000 },
                }),
            ]);
        });

        it('cancels an active fetch by terminating its worker and emitting cancelled', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            worker.terminate.mockImplementation(async () => {
                worker.emit('exit', 0);
                return 0;
            });

            worker.emit('message', { type: 'READY' });
            await service.cancelFetch(url);
            await expect(fetchPromise).resolves.toBeUndefined();

            expect(worker.terminate).toHaveBeenCalledTimes(1);
            expect(service.hasFetchedUrl(url)).toBe(false);
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url,
                    status: 'cancelled',
                })
            );
        });

        it('cancels a queued URL immediately without spawning a worker', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const queuedUrl = 'https://example.com/queued.xml';
            const firstFetch = service.fetchEpgFromUrl(url);
            const firstWorker = mockWorkerInstances[0];
            const queuedFetch = service.fetchEpgFromUrl(queuedUrl);

            // Cancel the queued URL while the first worker is still active.
            await service.cancelFetch(queuedUrl);
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url: queuedUrl,
                    status: 'cancelled',
                })
            );

            firstWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            await expect(firstFetch).resolves.toBeUndefined();
            await expect(queuedFetch).resolves.toBeUndefined();
            // Only the first URL ever spawned a worker.
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('ignores blank URLs in cancelFetch', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            await expect(service.cancelFetch('   ')).resolves.toBeUndefined();
            expect(windows[0].webContents.send).not.toHaveBeenCalled();
        });

        it('starts a fresh fetch when refreshing a queued source after cancelling it', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const queuedUrl = 'https://example.com/requeued.xml';
            const firstFetch = service.fetchEpgFromUrl(url);
            const firstWorker = mockWorkerInstances[0];
            const cancelledQueuedFetch = service.fetchEpgFromUrl(
                queuedUrl,
                {},
                true
            );

            await service.cancelFetch(queuedUrl);
            const refreshedQueuedFetch = service.fetchEpgFromUrl(
                queuedUrl,
                {},
                true
            );

            firstWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            await expect(firstFetch).resolves.toBeUndefined();
            await expect(cancelledQueuedFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(queuedUrl)).toBe('cancelled');
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(2);
            const secondWorker = mockWorkerInstances[1];
            secondWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 3, totalPrograms: 9 },
            });
            await expect(refreshedQueuedFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(queuedUrl)).toBe('completed');
            expect(service.hasFetchedUrl(queuedUrl)).toBe(true);
        });

        it('preserves completion when EPG_COMPLETE arrives before cancel termination finishes', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            worker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => resolve(0);
                })
            );

            worker.emit('message', { type: 'READY' });
            const cancelPromise = service.cancelFetch(url);
            await flushPromises();

            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 4, totalPrograms: 40 },
            });
            releaseTerminate();

            await expect(cancelPromise).resolves.toBeUndefined();
            await expect(fetchPromise).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('completed');
            expect(service.hasFetchedUrl(url)).toBe(true);

            const statuses = windows[0].webContents.send.mock.calls.map(
                (call: [string, { status: string }]) => call[1].status
            );
            expect(statuses).toContain('complete');
            expect(statuses).not.toContain('cancelled');
        });

        it('rejects without emitting cancelled when worker termination fails during cancelFetch', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            worker.terminate.mockRejectedValueOnce(new Error('terminate failed'));

            worker.emit('message', { type: 'READY' });
            await expect(service.cancelFetch(url)).rejects.toThrow(
                'terminate failed'
            );

            const statuses = windows[0].webContents.send.mock.calls.map(
                (call: [string, { status: string }]) => call[1].status
            );
            expect(statuses).not.toContain('cancelled');

            worker.terminate.mockResolvedValue(0);
            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 2 },
            });
            await expect(fetchPromise).resolves.toBeUndefined();
        });

        it('waits for an active cancellation before starting a forced refresh', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const cancelPromise = service.cancelFetch(url);
            const retryFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();
            expect(mockWorkerInstances).toHaveLength(1);

            releaseTerminate();
            await expect(cancelPromise).resolves.toBeUndefined();
            await expect(firstFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('cancelled');
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(2);
            mockWorkerInstances[1].emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 2, totalPrograms: 4 },
            });
            await expect(retryFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('completed');
        });

        it('does not terminate the worker when cancel arrives after publication crosses the commit boundary', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            const signal = new Int32Array(worker.workerData.cancelSignal);
            Atomics.store(signal, 0, 2); // Committing

            const cancelPromise = service.cancelFetch(url);
            await flushPromises();
            expect(worker.terminate).not.toHaveBeenCalled();

            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 5, totalPrograms: 50 },
            });
            await expect(cancelPromise).resolves.toBeUndefined();
            await expect(fetchPromise).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('completed');
            expect(service.hasFetchedUrl(url)).toBe(true);
            const statuses = windows[0].webContents.send.mock.calls.map(
                (call: [string, { status: string }]) => call[1].status
            );
            expect(statuses).toContain('complete');
            expect(statuses).not.toContain('cancelled');
        });

        it('retires queued work for the same URL even when an active worker is running', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const { epgSourceGeneration, requestEpgSource } =
                await import('./epg-source-generation');
            const initialGeneration = requestEpgSource(url);
            const activeFetch = service.fetchEpgFromUrl(url, {}, true);
            const worker = mockWorkerInstances[0];
            worker.terminate.mockImplementation(async () => {
                worker.emit('exit', 0);
                return 0;
            });

            await service.cancelFetch(url);
            await expect(activeFetch).resolves.toBeUndefined();
            // Any batch that queued this URL at the earlier generation is now retired.
            expect(epgSourceGeneration(url)).toBeGreaterThan(initialGeneration);
        });

        it('handles worker EPG_CANCELLED acknowledgement cleanly', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            worker.emit('message', { type: 'EPG_CANCELLED', url });

            await expect(fetchPromise).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('cancelled');
            expect(service.hasFetchedUrl(url)).toBe(false);
        });

        it('coalesces concurrent forced refreshes queued while an earlier worker is cancelling', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const cancelPromise = service.cancelFetch(url);
            const refresh1 = service.fetchEpgFromUrl(url, {}, true);
            const refresh2 = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();
            expect(mockWorkerInstances).toHaveLength(1);

            releaseTerminate();
            await expect(cancelPromise).resolves.toBeUndefined();
            await expect(firstFetch).resolves.toBeUndefined();
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(2);
            mockWorkerInstances[1].emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 3, totalPrograms: 6 },
            });
            await Promise.all([refresh1, refresh2]);
            await flushPromises();
            expect(mockWorkerInstances).toHaveLength(2);
        });

        it('invalidates the session fetched marker when a forced replacement takes the writer slot after a previous worker completes', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => resolve(0);
                })
            );

            firstWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 2, totalPrograms: 4 },
            });
            expect(service.hasFetchedUrl(url)).toBe(true);

            const replacementFetch = service.fetchEpgFromUrl(url, {}, true);
            releaseTerminate();
            await expect(firstFetch).resolves.toBeUndefined();
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(2);
            mockWorkerInstances[1].emit('message', {
                type: 'EPG_ERROR',
                error: 'replacement failed',
            });
            await expect(replacementFetch).rejects.toThrow(
                'replacement failed'
            );
            expect(service.hasFetchedUrl(url)).toBe(false);
        });

        it('tags worker errors with the failing worker generation even after source generation advances', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);
            const { retireEpgSource } =
                await import('./epg-source-generation');

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            firstWorker.emit('message', { type: 'READY' });
            const firstGeneration =
                windows[0].webContents.send.mock.calls.at(-1)?.[1].generation;

            retireEpgSource(url, { cancelOnly: true });
            const secondFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            firstWorker.emit('message', {
                type: 'EPG_ERROR',
                error: 'disk full during commit',
            });
            await expect(firstFetch).rejects.toThrow('disk full during commit');

            const errorEvent = windows[0].webContents.send.mock.calls
                .map((call: [string, { status: string; generation?: number }]) => call[1])
                .find((payload: { status: string }) => payload.status === 'error');
            expect(errorEvent?.generation).toBe(firstGeneration);

            await flushPromises();
            mockWorkerInstances[1].emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            await expect(secondFetch).resolves.toBeUndefined();
        });

        it('cancels a newly queued refresh immediately while an earlier worker is still shutting down', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const firstCancel = service.cancelFetch(url);
            const queuedReplacement = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            // Cancel the newly queued replacement before the first worker exits.
            await expect(service.cancelFetch(url)).resolves.toBeUndefined();
            expect(
                windows[0].webContents.send.mock.calls.some(
                    (call: [string, { status: string }]) =>
                        call[1].status === 'cancelled'
                )
            ).toBe(true);

            releaseTerminate();
            await expect(firstCancel).resolves.toBeUndefined();
            await expect(firstFetch).resolves.toBeUndefined();
            await expect(queuedReplacement).resolves.toBeUndefined();
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('ignores stale cancel clicks after an import has failed or been replaced', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            firstWorker.emit('message', { type: 'READY' });
            const firstImportId =
                windows[0].webContents.send.mock.calls.at(-1)?.[1].importId;

            firstWorker.emit('message', {
                type: 'EPG_ERROR',
                error: 'network error',
            });
            await expect(firstFetch).rejects.toThrow('network error');

            const sendCountAfterError =
                windows[0].webContents.send.mock.calls.length;
            await service.cancelFetch(url, firstImportId);
            await service.cancelFetch(url);
            expect(windows[0].webContents.send).toHaveBeenCalledTimes(
                sendCountAfterError
            );

            // A replacement refresh reuses the same source generation but gets a
            // new importId; a stale cancel with the old importId must not cancel it.
            const replacementFetch = service.fetchEpgFromUrl(url, {}, true);
            const secondWorker = mockWorkerInstances[1];
            secondWorker.emit('message', { type: 'READY' });
            await service.cancelFetch(url, firstImportId);
            expect(secondWorker.terminate).not.toHaveBeenCalled();

            secondWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 2 },
            });
            await expect(replacementFetch).resolves.toBeUndefined();
            expect(service.hasFetchedUrl(url)).toBe(true);
        });

        it('rearms the inactivity watchdog when cancel termination fails after the timer fired', async () => {
            jest.useFakeTimers();
            const service = new EpgWorkerService('[Test EPG]', 50);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            let rejectTerminate!: (error: Error) => void;
            worker.terminate.mockReturnValueOnce(
                new Promise<number>((_resolve, reject) => {
                    rejectTerminate = reject;
                })
            );

            const cancelPromise = service.cancelFetch(url);
            // Inactivity timeout fires while stopAllWorkers() is pending.
            jest.advanceTimersByTime(60);
            rejectTerminate(new Error('terminate rejected'));
            await expect(cancelPromise).rejects.toThrow('terminate rejected');

            // Watchdog must have been rearmed so a silent worker still times out.
            worker.terminate.mockResolvedValue(0);
            jest.advanceTimersByTime(60);
            await expect(fetchPromise).rejects.toThrow(
                'EPG fetch timed out after'
            );
        });

        it('cancels a replacement queued while a failed worker is still terminating', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);
            const { epgSourceGeneration } =
                await import('./epg-source-generation');

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service
                .fetchEpgFromUrl(url, {}, true)
                .catch(() => undefined);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => resolve(0);
                })
            );

            // First worker reports terminal error, then blocks in shutdown.
            firstWorker.emit('message', { type: 'EPG_ERROR', error: 'boom' });
            const replacementGen = epgSourceGeneration(url);
            const replacementId = service.registerQueuedImport(
                url,
                replacementGen
            );
            const replacementFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            // Cancel on the visible queued replacement row must cancel it instead
            // of matching the terminal failed worker's importId.
            await service.cancelFetch(url, replacementId);
            releaseTerminate();
            await firstFetch;
            await expect(replacementFetch).resolves.toBeUndefined();
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('preserves a queued replacement reservation during same-source cleanup so it stays cancellable', async () => {
            const { epgSourceGeneration } =
                await import('./epg-source-generation');
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service
                .fetchEpgFromUrl(url, {}, true)
                .catch(() => undefined);
            const firstWorker = mockWorkerInstances[0];
            let releaseStop!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseStop = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const clearPromise = service.clearEpgDataForSource(url);
            const replacementGen = epgSourceGeneration(url);
            const replacementId = service.registerQueuedImport(
                url,
                replacementGen
            );
            const replacementFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            // Old worker exits and source-clear worker starts, but replacement
            // reservation must survive startSourceClear() and remain cancellable.
            releaseStop();
            await firstFetch;
            await flushPromises();
            await service.cancelFetch(url, replacementId);

            const clearWorker = mockWorkerInstances[1];
            clearWorker.emit('message', { type: 'READY' });
            clearWorker.emit('message', { type: 'CLEAR_COMPLETE' });
            await clearPromise;
            await expect(replacementFetch).resolves.toBeUndefined();
            // Only the original worker + clear worker ever spawned; cancelled
            // replacement never started.
            expect(mockWorkerInstances).toHaveLength(2);
        });

        it('settles a queued reservation when the import is skipped by the session cache', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);
            const { epgSourceGeneration } =
                await import('./epg-source-generation');

            const service = new EpgWorkerService('[Test EPG]', 1000);
            service.markFetchedUrl(url);
            const gen = epgSourceGeneration(url);
            const queuedId = service.registerQueuedImport(url, gen);

            await expect(service.fetchEpgFromUrl(url)).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('skipped');
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url,
                    generation: gen,
                    importId: queuedId,
                    status: 'cancelled',
                })
            );
        });

        it('does not retire a queued replacement when a repeated cancel targets the shutting-down original importId', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);
            const { epgSourceGeneration } =
                await import('./epg-source-generation');

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            firstWorker.emit('message', { type: 'READY' });
            const firstImportId =
                windows[0].webContents.send.mock.calls.at(-1)?.[1].importId;

            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const firstCancel = service.cancelFetch(url, firstImportId);
            const replacementGen = epgSourceGeneration(url);
            service.registerQueuedImport(url, replacementGen);
            const replacementFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            // Repeated cancel carrying the original importId must not retire the
            // newer replacement queued at replacementGen.
            const duplicateCancel = service.cancelFetch(url, firstImportId);
            releaseTerminate();
            await Promise.all([firstCancel, duplicateCancel, firstFetch]);
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(2);
            mockWorkerInstances[1].emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 3 },
            });
            await expect(replacementFetch).resolves.toBeUndefined();
            expect(service.hasFetchedUrl(url)).toBe(true);
        });

        it('reuses the queued reservation importId across overlapping batches for the same URL and generation', async () => {
            const { epgSourceGeneration } =
                await import('./epg-source-generation');
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const gen = epgSourceGeneration(url);
            const firstId = service.registerQueuedImport(url, gen);
            const secondId = service.registerQueuedImport(url, gen);
            expect(secondId).toBe(firstId);
        });

        it('keeps sharing an in-flight committing import when cancel arrives after commit started', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url);
            const firstWorker = mockWorkerInstances[0];
            const signal = new Int32Array(firstWorker.workerData.cancelSignal);
            Atomics.store(signal, 0, 2); // Committing

            const cancelPromise = service.cancelFetch(url);
            const backgroundFetch = service.fetchEpgFromUrl(url);
            await flushPromises();

            firstWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 2, totalPrograms: 6 },
            });
            await Promise.all([cancelPromise, firstFetch, backgroundFetch]);
            await flushPromises();
            // Background caller shared the committing import instead of spawning a second worker.
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('settles a cancelled queued refresh immediately without waiting for an unrelated active worker', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            const queuedUrl = 'https://example.com/standalone-queued.xml';
            const queuedFetch = service.fetchEpgFromUrl(queuedUrl, {}, true);

            let queuedSettled = false;
            void queuedFetch.then(() => {
                queuedSettled = true;
            });

            await service.cancelFetch(queuedUrl);
            await flushPromises();
            expect(queuedSettled).toBe(true);
            expect(service.getLastFetchOutcome(queuedUrl)).toBe('cancelled');
            expect(mockWorkerInstances).toHaveLength(1);

            firstWorker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 1, totalPrograms: 1 },
            });
            await expect(firstFetch).resolves.toBeUndefined();
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('preserves cancellation across an EPG re-enable suspension wait', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseStop!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseStop = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const disablePromise = service.setEnabled(false);
            const reenablePromise = service.setEnabled(true);
            const queuedUrl = 'https://example.com/reenable-queued.xml';
            const queuedFetch = service.fetchEpgFromUrl(queuedUrl, {}, true);

            // Cancel while the request is waiting for the prior suspension shutdown.
            const { retireEpgSource } =
                await import('./epg-source-generation');
            retireEpgSource(queuedUrl, { cancelOnly: true });

            releaseStop();
            await Promise.all([disablePromise, reenablePromise, firstFetch]);
            await expect(queuedFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(queuedUrl)).toBe('cancelled');
            expect(mockWorkerInstances).toHaveLength(1);
        });

        it('emits an error progress update when local file authorization rejects', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const localPath = '/tmp/broken-auth-store.xml';
            service.localSourceAuthorizer = {
                authorize: jest.fn(),
                ensureAllowed: jest
                    .fn()
                    .mockRejectedValue(new Error('config store failed')),
            };

            await expect(service.fetchEpgFromUrl(localPath)).rejects.toThrow(
                'config store failed'
            );
            expect(windows[0].webContents.send).toHaveBeenCalledWith(
                'EPG_PROGRESS_UPDATE',
                expect.objectContaining({
                    url: localPath,
                    status: 'error',
                    error: 'config store failed',
                })
            );
        });

        it('does not retire a post-clear fetch when cancelling an old queued row while Clear All is draining', async () => {
            const { epgSourceGeneration } =
                await import('./epg-source-generation');
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseStop!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseStop = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            const queuedUrl = 'https://example.com/clear-overlap.xml';
            const oldGen = epgSourceGeneration(queuedUrl);
            const oldImportId = service.registerQueuedImport(queuedUrl, oldGen);
            const oldQueuedFetch = service.fetchEpgFromUrl(queuedUrl, {}, true);

            // Clear All starts draining the active worker and advances generation.
            const clearPromise = service.clearEpgData();
            // A fresh request for queuedUrl waits behind the global clear barrier.
            const postClearFetch = service.fetchEpgFromUrl(queuedUrl, {}, true);
            await flushPromises();

            // Cancelling the old queued row must NOT retire postClearFetch's generation.
            await service.cancelFetch(queuedUrl, oldImportId);

            releaseStop();
            await Promise.all([firstFetch, oldQueuedFetch]);
            await flushPromises();

            const clearWorker = mockWorkerInstances[1];
            clearWorker.emit('message', { type: 'READY' });
            clearWorker.emit('message', { type: 'CLEAR_COMPLETE' });
            await clearPromise;
            await flushPromises();

            expect(mockWorkerInstances).toHaveLength(3);
            mockWorkerInstances[2].emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 2, totalPrograms: 5 },
            });
            await expect(postClearFetch).resolves.toBeUndefined();
            expect(service.hasFetchedUrl(queuedUrl)).toBe(true);
        });

        it('omits committedPrograms on EPG_COMMIT_START for feeds smaller than 10,000 programmes', async () => {
            const windows = [createRendererWindow()];
            mockGetAllWindows.mockReturnValue(windows);

            const service = new EpgWorkerService('[Test EPG]', 1000);
            const fetchPromise = service.fetchEpgFromUrl(url);
            const worker = mockWorkerInstances[0];
            worker.emit('message', { type: 'READY' });
            worker.emit('message', {
                type: 'EPG_PROGRESS',
                stats: { totalChannels: 5, totalPrograms: 20_000 },
            });
            worker.emit('message', {
                type: 'EPG_COMMIT_START',
                stats: { totalChannels: 5, totalPrograms: 250 },
            });
            worker.emit('message', {
                type: 'EPG_COMPLETE',
                stats: { totalChannels: 5, totalPrograms: 250 },
            });
            await expect(fetchPromise).resolves.toBeUndefined();

            const savingPayload = windows[0].webContents.send.mock.calls
                .map((call: [string, { phase?: string; committedPrograms?: number }]) => call[1])
                .find((payload: { phase?: string }) => payload.phase === 'saving');
            expect(savingPayload?.committedPrograms).toBeUndefined();
        });

        it('matches Cancel against a queued reservation even when an older queued in-flight entry exists during source clear', async () => {
            const { epgSourceGeneration } =
                await import('./epg-source-generation');
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const firstFetch = service.fetchEpgFromUrl(url, {}, true);
            const firstWorker = mockWorkerInstances[0];
            let releaseStop!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseStop = () => {
                        firstWorker.emit('exit', 0);
                        resolve(0);
                    };
                })
            );

            // Cancel original worker, queue replacement #1 (in-flight), then clear source.
            const cancelFirst = service.cancelFetch(url);
            const queuedFirst = service.fetchEpgFromUrl(url, {}, true);
            const clearPromise = service.clearEpgDataForSource(url);

            // Replacement #2 reserves a new queuedBatchImportIds entry while waiting for clear.
            const postClearGen = epgSourceGeneration(url);
            const postClearId = service.registerQueuedImport(url, postClearGen);
            const postClearFetch = service.fetchEpgFromUrl(url, {}, true);
            await flushPromises();

            // Cancel targeting postClearId must cancel replacement #2 instead of being ignored.
            await service.cancelFetch(url, postClearId);

            releaseStop();
            await Promise.all([cancelFirst, firstFetch, queuedFirst]);
            await flushPromises();

            const clearWorker = mockWorkerInstances[1];
            clearWorker.emit('message', { type: 'READY' });
            clearWorker.emit('message', { type: 'CLEAR_COMPLETE' });
            await clearPromise;
            await expect(postClearFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('cancelled');
            expect(mockWorkerInstances).toHaveLength(2);
        });

        it('does not attach a background fetch to a failed worker still terminating', async () => {
            const service = new EpgWorkerService('[Test EPG]', 1000);
            const failedFetch = service
                .fetchEpgFromUrl(url, {}, true)
                .catch(() => undefined);
            const firstWorker = mockWorkerInstances[0];
            let releaseTerminate!: () => void;
            firstWorker.terminate.mockReturnValue(
                new Promise<number>((resolve) => {
                    releaseTerminate = () => resolve(0);
                })
            );

            firstWorker.emit('message', {
                type: 'EPG_ERROR',
                error: 'old worker failed',
            });
            const { epgSourceGeneration } =
                await import('./epg-source-generation');
            const queuedId = service.registerQueuedImport(
                url,
                epgSourceGeneration(url)
            );
            const bgFetch = service.fetchEpgFromUrl(url, {}, false);
            await flushPromises();

            await service.cancelFetch(url, queuedId);
            releaseTerminate();
            await failedFetch;
            await expect(bgFetch).resolves.toBeUndefined();
            expect(service.getLastFetchOutcome(url)).toBe('cancelled');
            expect(mockWorkerInstances).toHaveLength(1);
        });
    });
});
