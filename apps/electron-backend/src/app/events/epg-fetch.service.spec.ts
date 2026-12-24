const mockWorkerInstances: Array<{
    postMessage: jest.Mock;
    terminate: jest.Mock;
    emit: (event: string, ...args: unknown[]) => boolean;
}> = [];
const mockGetAllWindows = jest.fn(() => []);
const mockResolveWorkerRuntimeBootstrap = jest.fn();
const mockGetDatabase = jest.fn();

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
    const { EventEmitter } = require('events') as typeof import('events');

    class MockWorker extends EventEmitter {
        postMessage = jest.fn();
        terminate = jest.fn().mockResolvedValue(0);
    }

    return {
        Worker: jest.fn().mockImplementation(() => {
            const worker = new MockWorker();
            mockWorkerInstances.push(worker);
            return worker;
        }),
    };
});

jest.mock('../workers/worker-runtime-paths', () => ({
    resolveWorkerRuntimeBootstrap: (...args: unknown[]) =>
        mockResolveWorkerRuntimeBootstrap(...args),
}));

jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => mockGetDatabase(...args),
}));

async function flushPromises(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
}

describe('handleFetchEpg cancellation outcomes', () => {
    beforeEach(() => {
        jest.resetModules();
        jest.clearAllMocks();
        mockWorkerInstances.length = 0;
        mockResolveWorkerRuntimeBootstrap.mockReturnValue({
            workerPath: '/mock/workers/epg-parser.worker.js',
            workerPathCandidates: ['/mock/workers/epg-parser.worker.js'],
            nativeModuleSearchPaths: [
                '/mock/resources/app.asar.unpacked/node_modules',
            ],
        });
    });

    it('offers the next remote guide during a large save and preserves partial batch success', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const result = handleFetchEpg(
            ['https://a.example/guide', 'https://b.example/guide'],
            {},
            true
        );
        await flushPromises();
        expect(mockWorkerInstances).toHaveLength(1);
        const writer = mockWorkerInstances[0];
        writer.emit('message', { type: 'READY' });
        writer.emit('message', { type: 'EPG_DATABASE_READY' });
        writer.emit('message', {
            type: 'EPG_COMMIT_START',
            canPrepareNext: true,
        });
        await flushPromises();
        expect(mockWorkerInstances).toHaveLength(2);
        const next = mockWorkerInstances[1];
        next.emit('message', { type: 'READY' });
        next.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        writer.emit('message', { type: 'EPG_ERROR', error: 'failed write' });
        await flushPromises();
        expect(next.postMessage).toHaveBeenLastCalledWith({
            type: 'EPG_WRITER_READY',
        });
        next.emit('message', { type: 'EPG_COMPLETE' });
        await expect(result).resolves.toEqual({
            success: true,
            message: 'failed write',
            skipped: [],
        });
    });

    it('defers a local permission prompt after the preceding preparation fails', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { epgWorkerService } = await import('./epg-worker.service');
        const ensureAllowed = jest.fn().mockResolvedValue(false);
        epgWorkerService.localSourceAuthorizer = { authorize: jest.fn(), ensureAllowed };
        const pending = handleFetchEpg(
            ['https://a.example/guide', 'https://b.example/guide', '/tmp/example.xml'],
            {},
            true
        );
        await flushPromises();
        const writer = mockWorkerInstances[0];
        writer.emit('message', { type: 'EPG_COMMIT_START', canPrepareNext: true });
        await flushPromises();
        mockWorkerInstances[1].emit('message', { type: 'EPG_ERROR', error: 'invalid XML' });
        await flushPromises();
        const early = ensureAllowed.mock.calls.length;
        writer.emit('message', { type: 'EPG_COMPLETE' });
        await expect(pending).resolves.toMatchObject({ success: true });
        expect(early).toBe(0);
        expect(ensureAllowed).toHaveBeenCalledTimes(1);
    });

    it('reports cancelled instead of success when an active forced fetch is cancelled', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { epgWorkerService: service } =
            await import('./epg-worker.service');
        const url = 'https://cancelled.example/epg';
        const pending = handleFetchEpg([url], {}, true);
        await flushPromises();
        mockWorkerInstances[0].terminate.mockImplementation(async () => {
            mockWorkerInstances[0].emit('exit', 0);
            return 0;
        });

        await service.cancelFetch(url);
        await expect(pending).resolves.toEqual({
            success: false,
            cancelled: true,
            skipped: [],
        });
    });

    it('keeps success when a batch has fresh guides alongside cancelled or failed stale sources', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { epgWorkerService: service } =
            await import('./epg-worker.service');
        const freshUrl = 'https://fresh-batch.example/epg';
        const failUrl = 'https://fail-batch.example/epg';
        const cancelUrl = 'https://stale-batch.example/epg';
        const limit = jest
            .fn()
            .mockResolvedValueOnce([{ updatedAt: new Date().toISOString() }])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([]);
        mockGetDatabase.mockResolvedValue({
            select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
        });

        const pending = handleFetchEpg([freshUrl, failUrl, cancelUrl]);
        await flushPromises();
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_ERROR',
            error: 'import boom',
        });
        await flushPromises();
        await service.cancelFetch(cancelUrl);

        await expect(pending).resolves.toEqual({
            success: true,
            message: 'import boom',
            skipped: [freshUrl],
        });
    });

    it('reports cancelled when a source is retired during its freshness check', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { retireEpgSource } = await import('./epg-source-generation');
        const url = 'https://retired-freshness.example/epg';
        let resolveLimit!: (rows: unknown[]) => void;
        mockGetDatabase.mockResolvedValue({
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () =>
                            new Promise((resolve) => {
                                resolveLimit = resolve;
                            }),
                    }),
                }),
            }),
        });

        const pending = handleFetchEpg([url]);
        await flushPromises();
        retireEpgSource(url);
        resolveLimit([]);

        await expect(pending).resolves.toEqual({
            success: false,
            cancelled: true,
            skipped: [],
        });
    });

    it('shares an already-active import outcome across an overlapping batch instead of starting a second import after failure', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const activeUrl = 'https://active-overlap.example/epg';
        const otherUrl = 'https://other-overlap.example/epg';
        mockGetDatabase.mockResolvedValue({
            select: () => ({
                from: () => ({
                    where: () => ({ limit: async () => [] }),
                }),
            }),
        });

        const firstBatch = handleFetchEpg([activeUrl], {}, true);
        await flushPromises();
        expect(mockWorkerInstances).toHaveLength(1);

        const overlappingBatch = handleFetchEpg([otherUrl, activeUrl], {}, true);
        await flushPromises();

        // Active source fails before the overlapping batch reaches it.
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_ERROR',
            error: 'active failed',
        });
        await expect(firstBatch).resolves.toEqual({
            success: false,
            message: 'active failed',
            skipped: [],
        });
        await flushPromises();

        // Only otherUrl starts a worker; activeUrl shares the failed attempt's outcome.
        expect(mockWorkerInstances).toHaveLength(2);
        mockWorkerInstances[1].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await expect(overlappingBatch).resolves.toEqual({
            success: true,
            message: 'active failed',
            skipped: [],
        });
        expect(mockWorkerInstances).toHaveLength(2);
    });

    it('skips a retired shared local import without waiting for an obsolete permission prompt', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { epgWorkerService: service } =
            await import('./epg-worker.service');
        const { retireEpgSource } = await import('./epg-source-generation');
        const firstUrl = 'https://first-before-prompt.example/epg';
        const localUrl = '/tmp/prompted-guide.xml';
        const laterUrl = 'https://later.example/epg';
        let resolvePrompt!: (allowed: boolean) => void;
        service.localSourceAuthorizer = {
            authorize: jest.fn(),
            ensureAllowed: jest.fn(
                () =>
                    new Promise<boolean>((resolve) => {
                        resolvePrompt = resolve;
                    })
            ),
        };
        mockGetDatabase.mockResolvedValue({
            select: () => ({
                from: () => ({
                    where: () => ({ limit: async () => [] }),
                }),
            }),
        });

        const promptBatch = handleFetchEpg([localUrl], {}, true);
        await flushPromises();

        // Second batch shares localUrl while running firstUrl, then localUrl is retired.
        const secondBatch = handleFetchEpg(
            [firstUrl, localUrl, laterUrl],
            {},
            true
        );
        await flushPromises();
        retireEpgSource(localUrl);
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await flushPromises();

        // laterUrl must proceed immediately without waiting for resolvePrompt.
        expect(mockWorkerInstances).toHaveLength(2);
        mockWorkerInstances[1].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await expect(secondBatch).resolves.toEqual({
            success: true,
            skipped: [],
        });

        resolvePrompt(true);
        await expect(promptBatch).resolves.toEqual({
            success: false,
            cancelled: true,
            skipped: [],
        });
    });

    it('emits cancelled immediately when clearing a source that is queued behind an active batch import', async () => {
        const { handleFetchEpg } =
            await import('./epg-fetch.service');
        const { epgWorkerService } =
            await import('./epg-worker.service');
        const send = jest.fn();
        mockGetAllWindows.mockReturnValue([{ webContents: { send } }]);
        const firstUrl = 'https://example.com/active-first.xml';
        const queuedUrl = 'https://example.com/queued-removed.xml';

        const batchPromise = handleFetchEpg([firstUrl, queuedUrl], {}, true);
        await flushPromises();

        const queuedEvent = send.mock.calls
            .map(([, payload]) => payload)
            .find(
                (payload) =>
                    payload.url === queuedUrl && payload.status === 'queued'
            );
        expect(queuedEvent).toEqual(
            expect.objectContaining({
                url: queuedUrl,
                status: 'queued',
                generation: expect.any(Number),
                importId: expect.any(Number),
            })
        );

        const clearPromise = epgWorkerService.clearEpgDataForSource(queuedUrl);
        await flushPromises();

        // Queued row must be cancelled right away while firstUrl is still active.
        expect(send).toHaveBeenCalledWith(
            'EPG_PROGRESS_UPDATE',
            expect.objectContaining({
                url: queuedUrl,
                status: 'cancelled',
                generation: queuedEvent.generation,
                importId: queuedEvent.importId,
            })
        );

        // Complete the clear worker and the still-running firstUrl import.
        const clearWorker = mockWorkerInstances[1];
        clearWorker.emit('message', { type: 'READY' });
        clearWorker.emit('message', { type: 'CLEAR_COMPLETE' });
        await clearPromise;

        mockWorkerInstances[0].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await expect(batchPromise).resolves.toEqual({
            success: true,
            skipped: [],
        });
        expect(mockWorkerInstances).toHaveLength(2);
    });

    it('replays current live progress when Refresh joins an already-active import', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const send = jest.fn();
        mockGetAllWindows.mockReturnValue([{ webContents: { send } }]);
        const url = 'https://stalled-refresh.example/epg';

        const activeRefresh = handleFetchEpg([url], {}, true);
        await flushPromises();
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_PROGRESS',
            stats: { totalChannels: 4, totalPrograms: 120 },
        });
        await flushPromises();

        const initialLoading = [...send.mock.calls]
            .reverse()
            .map(([, payload]) => payload)
            .find((payload) => payload.url === url && payload.status === 'loading');
        expect(initialLoading).toEqual(
            expect.objectContaining({
                url,
                status: 'loading',
                phase: 'parsing',
                stats: { totalChannels: 4, totalPrograms: 120 },
                importId: expect.any(Number),
            })
        );

        send.mockClear();
        const secondRefresh = handleFetchEpg([url], {}, true);
        await flushPromises();

        // Must replay the active loading status with the same importId and no duplicate worker.
        expect(mockWorkerInstances).toHaveLength(1);
        expect(send).toHaveBeenCalledWith(
            'EPG_PROGRESS_UPDATE',
            expect.objectContaining({
                url,
                status: 'loading',
                phase: 'parsing',
                stats: { totalChannels: 4, totalPrograms: 120 },
                generation: initialLoading.generation,
                importId: initialLoading.importId,
            })
        );

        mockWorkerInstances[0].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 4, totalPrograms: 120 },
        });
        await expect(Promise.all([activeRefresh, secondRefresh])).resolves.toEqual([
            { success: true, skipped: [] },
            { success: true, skipped: [] },
        ]);
    });

    it('returns success when a background batch cancels its remaining source but retains a session-cached source', async () => {
        const { handleFetchEpg } = await import('./epg-fetch.service');
        const { epgWorkerService: service } =
            await import('./epg-worker.service');
        const cachedUrl = 'https://session-cached.example/epg';
        const cancelledUrl = 'https://cancel-remaining.example/epg';
        mockGetDatabase.mockResolvedValue({
            select: () => ({
                from: () => ({
                    where: () => ({ limit: async () => [] }),
                }),
            }),
        });
        service.markFetchedUrl(cachedUrl);

        const batchPromise = handleFetchEpg([cachedUrl, cancelledUrl]);
        await flushPromises();
        await service.cancelFetch(cancelledUrl);

        await expect(batchPromise).resolves.toEqual({
            success: true,
            skipped: [],
        });
    });
});
