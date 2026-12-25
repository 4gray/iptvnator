/** Import admission across separate IPC requests; worker lifecycle stays real. */
import type { EventEmitter } from 'node:events';

interface MockWorker extends EventEmitter {
    postMessage: jest.Mock;
    terminate: jest.Mock;
}
const mockWorkers: MockWorker[] = [];
jest.mock('electron', () => ({
    app: { isPackaged: false, getAppPath: () => '/mock/app.asar' },
    BrowserWindow: { getAllWindows: () => [] },
}));
jest.mock('worker_threads', () => {
    const { EventEmitter } = require('events');
    return {
        Worker: jest.fn().mockImplementation(() => {
            const worker = new EventEmitter();
            worker.postMessage = jest.fn();
            worker.terminate = jest.fn(() => {
                worker.emit('exit', 0);
                return Promise.resolve(0);
            });
            mockWorkers.push(worker);
            return worker;
        }),
    };
});
jest.mock('../workers/worker-runtime-paths', () => ({
    resolveWorkerRuntimeBootstrap: () => ({
        workerPath: '/mock/epg-parser.worker.js',
        nativeModuleSearchPaths: [],
    }),
}));

import { EpgWorkerService } from './epg-worker.service';
import { epgSourceGeneration, retireEpgSource } from './epg-source-generation';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const firstUrl = 'https://first.example/guide';
const queuedUrl = 'https://queued.example/guide';
const complete = (worker: MockWorker) => {
    worker.emit('message', { type: 'READY' });
    const command = worker.postMessage.mock.calls[0]?.[0].type;
    if (!command) return; // Retired workers ignore READY and cannot write.
    worker.emit('message', {
        type: command === 'FETCH_EPG' ? 'EPG_COMPLETE' : 'CLEAR_COMPLETE',
    });
};

describe('EPG import queue', () => {
    let service: EpgWorkerService;
    beforeEach(() => {
        mockWorkers.length = 0;
        jest.spyOn(console, 'log').mockImplementation();
        jest.spyOn(console, 'error').mockImplementation();
        service = new EpgWorkerService('[queue test]', 1000);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const saving = (worker: MockWorker) => {
        worker.emit('message', { type: 'READY' });
        worker.emit('message', { type: 'EPG_DATABASE_READY' });
        worker.emit('message', {
            type: 'EPG_COMMIT_START',
            canPrepareNext: true,
            stats: { totalChannels: 1, totalPrograms: 100_000 },
        });
    };

    it('stages one successor but waits for confirmed exit before publication', async () => {
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        const third = service.fetchEpgFromUrl('https://third.example/guide');
        saving(mockWorkers[0]);
        await flush();
        expect(mockWorkers).toHaveLength(2);
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        expect(preparing.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'FETCH_EPG',
                deferPublication: true,
            })
        );
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        let finish!: () => void;
        writer.terminate.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
        );
        writer.emit('message', { type: 'EPG_COMPLETE' });
        await flush();
        expect(preparing.postMessage).toHaveBeenCalledTimes(1);
        finish();
        await first;
        await flush();
        expect(preparing.postMessage).toHaveBeenLastCalledWith({
            type: 'EPG_WRITER_READY',
        });
        expect(mockWorkers).toHaveLength(2);
        preparing.emit('message', { type: 'EPG_COMPLETE' });
        await second;
        await flush();
        complete(mockWorkers[2]);
        await third;
    });

    it.each(['cancel', 'failure'])(
        'does not bypass the writer after early preparation %s',
        async (reason) => {
            const first = service.fetchEpgFromUrl(firstUrl);
            const second = service.fetchEpgFromUrl(queuedUrl);
            const third = service.fetchEpgFromUrl(
                'https://third.example/guide'
            );
            saving(mockWorkers[0]);
            await flush();
            const preparing = mockWorkers[1];
            preparing.emit('message', { type: 'READY' });
            if (reason === 'cancel') {
                preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
                await service.cancelFetch(queuedUrl);
                await second;
            } else {
                preparing.emit('message', {
                    type: 'EPG_ERROR',
                    error: 'invalid XML',
                });
                await expect(second).rejects.toThrow('invalid XML');
            }
            await flush();
            expect(mockWorkers).toHaveLength(2);
            mockWorkers[0].emit('message', { type: 'EPG_COMPLETE' });
            await first;
            await flush();
            expect(preparing.postMessage).toHaveBeenCalledTimes(1);
            complete(mockWorkers[2]);
            await third;
        }
    );

    it('pauses the waiting worker timeout and rearms it after writer permission', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        saving(mockWorkers[0]);
        await flush();
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        jest.advanceTimersByTime(600);
        writer.emit('message', {
            type: 'EPG_COMMIT_PROGRESS',
            committedPrograms: 10_000,
        });
        jest.advanceTimersByTime(600);
        expect(preparing.terminate).not.toHaveBeenCalled();
        writer.emit('message', { type: 'EPG_COMPLETE' });
        await first;
        await flush();
        expect(preparing.postMessage).toHaveBeenLastCalledWith({
            type: 'EPG_WRITER_READY',
        });
        jest.advanceTimersByTime(1001);
        await expect(second).rejects.toThrow('timed out');
    });

    it('retires the staged worker as well as the writer when EPG is disabled', async () => {
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        saving(mockWorkers[0]);
        await flush();
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        await service.setEnabled(false);
        await Promise.all([first, second]);
        expect(preparing.postMessage).toHaveBeenCalledTimes(1);
        expect(writer.terminate).toHaveBeenCalledTimes(1);
        expect(preparing.terminate).toHaveBeenCalledTimes(1);
    });

    it('settles a retired preparation even if reconciliation never reaches its clear', async () => {
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        const third = service.fetchEpgFromUrl('https://third.example/guide');
        saving(mockWorkers[0]);
        await flush();
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        retireEpgSource(queuedUrl);
        writer.emit('message', { type: 'EPG_COMPLETE' });
        await first;
        await flush();
        expect(preparing.terminate).toHaveBeenCalledTimes(1);
        expect(preparing.postMessage).toHaveBeenCalledTimes(1);
        await second;
        expect(service.getLastFetchOutcome(queuedUrl)).toBe('cancelled');
        complete(mockWorkers[2]);
        await third;
    });

    it('waits for a source clear already writing when the previous import exits', async () => {
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        saving(mockWorkers[0]);
        await flush();
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        preparing.emit('message', { type: 'EPG_DATABASE_READY' });
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        const clear = service.clearEpgDataForSource(
            'https://removed.example/guide'
        );
        await flush();
        const clearing = mockWorkers[2];
        clearing.emit('message', { type: 'READY' });
        await flush();
        expect(clearing.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'CLEAR_EPG_SOURCE' })
        );
        writer.emit('message', { type: 'EPG_COMPLETE' });
        await first;
        await flush();
        const commandsBeforeClear = preparing.postMessage.mock.calls.length;
        clearing.emit('message', { type: 'CLEAR_COMPLETE' });
        await clear;
        await flush();
        expect(preparing.postMessage).toHaveBeenLastCalledWith({
            type: 'EPG_WRITER_READY',
        });
        preparing.emit('message', { type: 'EPG_COMPLETE' });
        await second;
        expect(commandsBeforeClear).toBe(1);
    });

    it('rejects a prepared successor when writer shutdown cannot be confirmed', async () => {
        const first = service.fetchEpgFromUrl(firstUrl);
        const second = service.fetchEpgFromUrl(queuedUrl);
        saving(mockWorkers[0]);
        await flush();
        const [writer, preparing] = mockWorkers;
        preparing.emit('message', { type: 'READY' });
        preparing.emit('message', { type: 'EPG_WAIT_FOR_WRITER' });
        writer.terminate.mockRejectedValue(new Error('writer still busy'));
        writer.emit('message', { type: 'EPG_ERROR', error: 'save failed' });
        await Promise.all([
            expect(first).rejects.toThrow('save failed'),
            expect(second).rejects.toThrow('writer still busy'),
        ]);
        expect(preparing.postMessage).toHaveBeenCalledTimes(1);
    });

    it('waits for the previous worker exit and deduplicates a queued forced source with its trust options', async () => {
        const first = service.fetchEpgFromUrl(firstUrl, {}, true);
        const worker = mockWorkers[0];
        let finish!: () => void;
        worker.terminate.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
        );
        const options = { trustedInsecureTlsHosts: ['queued.example'] };
        const next = service.fetchEpgFromUrl(queuedUrl, options, true);
        const duplicate = service.fetchEpgFromUrl(queuedUrl, options, true);
        const beforeCompletion = mockWorkers.length;
        complete(worker);
        await flush();
        const beforeExit = mockWorkers.length;
        finish();
        await first;
        await flush();
        complete(mockWorkers[1]);
        await Promise.all([next, duplicate]);
        expect(beforeCompletion).toBe(1);
        expect(beforeExit).toBe(1);
        expect(mockWorkers).toHaveLength(2);
        expect(mockWorkers[1].postMessage).toHaveBeenCalledWith({
            type: 'FETCH_EPG',
            url: queuedUrl,
            options,
        });
    });

    it('continues with the next source after the first import fails', async () => {
        const first = service
            .fetchEpgFromUrl(firstUrl, {}, true)
            .catch((error: Error) => error.message);
        const next = service.fetchEpgFromUrl(queuedUrl, {}, true);
        const beforeFailure = mockWorkers.length;
        mockWorkers[0].emit('message', {
            type: 'EPG_ERROR',
            error: 'bad guide',
        });
        expect(await first).toBe('bad guide');
        await flush();
        complete(mockWorkers[1]);
        await next;
        expect(beforeFailure).toBe(1);
        expect(service.hasFetchedUrl(queuedUrl)).toBe(true);
    });

    it('fails a queued source after unconfirmed shutdown and permits a later successful retry', async () => {
        const first = service.fetchEpgFromUrl(firstUrl, {}, true);
        const worker = mockWorkers[0];
        worker.terminate.mockRejectedValue(new Error('still running'));
        const queued = service.fetchEpgFromUrl(queuedUrl, {}, true).then(
            () => 'completed',
            (error: Error) => error.message
        );
        complete(worker);
        await first;
        await flush();
        for (const extra of mockWorkers.slice(1)) complete(extra);
        expect(await queued).toBe('still running');
        expect(mockWorkers).toHaveLength(1);
        worker.terminate.mockResolvedValue(0);
        const retry = service.fetchEpgFromUrl(queuedUrl, {}, true);
        await flush();
        complete(mockWorkers[1]);
        await retry;
        expect(mockWorkers).toHaveLength(2);
    });

    it.each(['all', 'source'])(
        '%s clear retires a queued source and a fresh request does not inherit its cancelled promise',
        async (kind) => {
            const progress = jest.spyOn(service, 'sendProgressToRenderer');
            const first = service.fetchEpgFromUrl(firstUrl, {}, true);
            const retired = service.fetchEpgFromUrl(queuedUrl, {}, true);
            const generation = epgSourceGeneration(queuedUrl);
            const beforeClear = mockWorkers.length;
            const clear =
                kind === 'all'
                    ? service.clearEpgData()
                    : service.clearEpgDataForSource(queuedUrl);
            const replacement = service.fetchEpgFromUrl(queuedUrl, {}, true);
            await flush();
            // Source cleanup may run beside an unrelated active import; global
            // cleanup stops that import. Neither should start the queued source.
            if (kind === 'source') complete(mockWorkers[0]);
            await first;
            await flush();
            for (const worker of mockWorkers.slice(1)) complete(worker);
            await clear;
            await flush();
            const replacementWorker = mockWorkers[mockWorkers.length - 1];
            complete(replacementWorker);
            await Promise.all([retired, replacement]);
            expect(beforeClear).toBe(1);
            expect(mockWorkers).toHaveLength(3);
            expect(replacementWorker.postMessage).toHaveBeenCalledWith({
                type: 'FETCH_EPG',
                url: queuedUrl,
                options: {},
            });
            expect(progress).toHaveBeenCalledWith(
                queuedUrl,
                'cancelled',
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                generation,
                { importId: expect.any(Number) }
            );
        }
    );

    it('keeps the import slot free while local authorization is pending and clear does not wait for approval', async () => {
        let approve!: (allowed: boolean) => void;
        service.localSourceAuthorizer = {
            authorize: jest.fn(),
            ensureAllowed: () =>
                new Promise<boolean>((resolve) => {
                    approve = resolve;
                }),
        };
        const local = service.fetchEpgFromUrl(
            '/tmp/queued-local.xml',
            {},
            true
        );
        const remote = service.fetchEpgFromUrl(firstUrl, {}, true);
        const queued = service.fetchEpgFromUrl(queuedUrl, {}, true);
        const beforeClear = mockWorkers.length;
        const clear = service.clearEpgData();
        await flush();
        for (const worker of mockWorkers.slice(1)) complete(worker);
        await clear;
        approve(true);
        await Promise.all([local, remote, queued]);
        expect(beforeClear).toBe(1);
        expect(mockWorkers).toHaveLength(2);
    });

    it('holds a source clear only until another import has opened its guide', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        const fetch = service.fetchEpgFromUrl(firstUrl, {}, true);
        const importing = mockWorkers[0];
        importing.emit('message', { type: 'READY' });
        const clear = service.clearEpgDataForSource(queuedUrl);
        await flush();
        const clearing = mockWorkers[1];
        clearing.emit('message', { type: 'READY' });
        jest.advanceTimersByTime(600);
        importing.emit('message', { type: 'EPG_MIGRATION_PROGRESS' });
        jest.advanceTimersByTime(600);
        expect(clearing.terminate).not.toHaveBeenCalled();
        expect(clearing.postMessage).not.toHaveBeenCalled();
        importing.emit('message', { type: 'EPG_DATABASE_READY' });
        await flush();
        expect(clearing.postMessage).toHaveBeenCalledWith({
            type: 'CLEAR_EPG_SOURCE',
            sourceUrl: queuedUrl,
        });
        clearing.emit('message', { type: 'CLEAR_COMPLETE' });
        await clear;
        importing.emit('message', { type: 'EPG_COMPLETE' });
        await fetch;
    });

    it('fails an admitted waiter if migration shutdown fails and allows a later retry', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        const fetch = service.fetchEpgFromUrl(firstUrl, {}, true);
        const timedOut = fetch.catch((error: Error) => error.message);
        const importing = mockWorkers[0];
        importing.terminate.mockRejectedValue(new Error('still running'));
        importing.emit('message', { type: 'READY' });
        const clear = service.clearEpgDataForSource(queuedUrl);
        const outcome = jest.fn();
        void clear.then(
            () => outcome('completed'),
            (error: Error) => outcome(error.message)
        );
        await flush();
        const clearing = mockWorkers[1];
        clearing.emit('message', { type: 'READY' });
        jest.advanceTimersByTime(1000);
        await expect(timedOut).resolves.toContain('timed out');
        await flush();
        expect(outcome).toHaveBeenCalledWith('still running');
        expect(clearing.postMessage).not.toHaveBeenCalled();
        expect(clearing.terminate).toHaveBeenCalledTimes(1);
        importing.terminate.mockResolvedValue(0);
        const retry = service.clearEpgDataForSource(queuedUrl);
        await flush();
        complete(mockWorkers[2]);
        await retry;
    });

    it('rechecks failed shutdowns registered while a ready fetch waits on another clear', async () => {
        const clear = service.clearEpgDataForSource(firstUrl);
        await flush();
        const clearing = mockWorkers[0];
        clearing.emit('message', { type: 'READY' });
        const fetch = service.fetchEpgFromUrl(queuedUrl, {}, true);
        const importing = mockWorkers[1];
        importing.emit('message', { type: 'READY' });
        let finish!: () => void;
        clearing.terminate.mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
        );
        clearing.emit('message', { type: 'CLEAR_COMPLETE' });
        await flush();
        importing.terminate.mockRejectedValue(new Error('still running'));
        await expect(service.clearEpgDataForSource(queuedUrl)).rejects.toThrow(
            'still running'
        );
        finish();
        await clear;
        await flush();
        expect(importing.postMessage).not.toHaveBeenCalled();
        await expect(fetch).resolves.toBeUndefined();
    });

    it('keeps migration heartbeats active after a failed cancellation', async () => {
        jest.useFakeTimers();
        const fetch = service.fetchEpgFromUrl(firstUrl, {}, true);
        const outcome = fetch.catch((error: Error) => error.message);
        const importing = mockWorkers[0];
        importing.emit('message', { type: 'READY' });
        importing.terminate.mockRejectedValueOnce(new Error('still running'));
        await expect(service.cancelFetch(firstUrl)).rejects.toThrow(
            'still running'
        );
        jest.advanceTimersByTime(600);
        importing.emit('message', { type: 'EPG_MIGRATION_PROGRESS' });
        jest.advanceTimersByTime(600);
        importing.emit('message', { type: 'EPG_DATABASE_READY' });
        importing.emit('message', { type: 'EPG_COMPLETE' });
        await expect(outcome).resolves.toBeUndefined();
        expect(service.hasFetchedUrl(firstUrl)).toBe(true);
    });

    it('gives a fetch its full timeout after a pending clear releases the guide', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate'] });
        const clear = service.clearEpgDataForSource(firstUrl);
        await flush();
        const clearing = mockWorkers[0];
        clearing.emit('message', { type: 'READY' });
        const fetch = service.fetchEpgFromUrl(queuedUrl, {}, true);
        const outcome = fetch.catch((error: Error) => error.message);
        const importing = mockWorkers[1];
        importing.emit('message', { type: 'READY' });
        jest.advanceTimersByTime(600);
        expect(importing.postMessage).not.toHaveBeenCalled();
        clearing.emit('message', { type: 'CLEAR_COMPLETE' });
        await clear;
        await flush();
        expect(importing.postMessage).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(999);
        expect(importing.terminate).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        await expect(outcome).resolves.toContain('timed out');
    });

    it('emits cancelled immediately for a queued in-flight source when cleared while another import is active', async () => {
        const progress = jest.spyOn(service, 'sendProgressToRenderer');
        const first = service.fetchEpgFromUrl(firstUrl, {}, true);
        const queued = service.fetchEpgFromUrl(queuedUrl, {}, true);
        const generation = epgSourceGeneration(queuedUrl);

        const clear = service.clearEpgDataForSource(queuedUrl);
        await flush();

        // Must emit cancelled before firstUrl finishes so the queued row clears immediately.
        expect(progress).toHaveBeenCalledWith(
            queuedUrl,
            'cancelled',
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            generation,
            { importId: expect.any(Number) }
        );
        await expect(queued).resolves.toBeUndefined();

        complete(mockWorkers[1]);
        await clear;
        complete(mockWorkers[0]);
        await first;
    });
});
