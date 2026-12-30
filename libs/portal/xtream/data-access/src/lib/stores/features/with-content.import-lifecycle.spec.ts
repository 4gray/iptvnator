import { TestBed } from '@angular/core/testing';
import { SourceActivityService } from '@iptvnator/services';
import type { XtreamOperationOptions } from '../../data-sources/xtream-data-source.interface';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    waitForCondition,
} from './with-content.feature.spec-helpers';

const TestStore = createContentTestStore(async () => 'active');

describe('Xtream import session lifecycle', () => {
    let store: InstanceType<typeof TestStore>;
    let dataSource: { getCategories: jest.Mock; getContent: jest.Mock };
    let databaseService: {
        createOperationId: jest.Mock;
        setXtreamImportStatus: jest.Mock;
        clearXtreamImportCache: jest.Mock;
        cancelOperation: jest.Mock;
    };
    let api: { cancelSession: jest.Mock };

    beforeEach(() => {
        localStorage.clear();
        let nextId = 0;
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getContent: jest.fn().mockResolvedValue([]),
        };
        databaseService = {
            createOperationId: jest.fn(() => `synthetic-${++nextId}`),
            setXtreamImportStatus: jest.fn().mockResolvedValue(true),
            clearXtreamImportCache: jest.fn().mockResolvedValue(true),
            cancelOperation: jest.fn().mockResolvedValue(false),
        };
        api = { cancelSession: jest.fn().mockResolvedValue(false) };
        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestStore, {
                dataSource,
                databaseService,
                xtreamApiService: api,
                pendingRestoreService: createPendingRestoreServiceMock(),
                dataService: {},
            }),
        });
        store = TestBed.inject(TestStore);
    });

    afterEach(() => localStorage.clear());

    it('starts all category reads in parallel and publishes each result to its own type', async () => {
        const live = createDeferred<{ category_id: string }[]>();
        const vod = createDeferred<{ category_id: string }[]>();
        const series = createDeferred<{ category_id: string }[]>();
        const requests = { live, vod, series };
        dataSource.getCategories.mockImplementation(
            (_playlist, _credentials, type: keyof typeof requests) =>
                requests[type].promise
        );

        const task = store.fetchAllCategories();
        expect(
            dataSource.getCategories.mock.calls.map((call) => call[2])
        ).toEqual(['live', 'vod', 'series']);
        series.resolve([{ category_id: 'synthetic-series' }]);
        live.resolve([{ category_id: 'synthetic-live' }]);
        await Promise.resolve();
        expect(store.liveCategories()).toEqual([]);
        expect(store.serialCategories()).toEqual([]);
        expect(store.isLoadingCategories()).toBe(true);

        vod.resolve([{ category_id: 'synthetic-vod' }]);
        await task;
        expect(store.liveCategories()).toEqual([
            { category_id: 'synthetic-live' },
        ]);
        expect(store.vodCategories()).toEqual([
            { category_id: 'synthetic-vod' },
        ]);
        expect(store.serialCategories()).toEqual([
            { category_id: 'synthetic-series' },
        ]);
        expect(store.isLoadingCategories()).toBe(false);
    });

    it('reads the open section first and keeps loading until every type is in', async () => {
        const loadingAtRead: boolean[] = [];
        dataSource.getContent.mockImplementation(async () => {
            loadingAtRead.push(store.isLoadingContent());
            return [];
        });

        await store.initializeContent('series');

        expect(dataSource.getContent.mock.calls.map((call) => call[2])).toEqual(
            ['series', 'live', 'movie']
        );
        expect(loadingAtRead).toEqual([true, true, true]);
        expect(store.isLoadingContent()).toBe(false);
    });

    it('reads saved rows ahead of the account check and stops at the first remote read when it is refused', async () => {
        const accountActive = createDeferred<boolean>();
        dataSource.getContent.mockImplementation(
            async (_playlist, _credentials, type, _p, _t, options) => {
                // Live is saved; movies would have to come from the provider.
                if (type === 'movie') await options.beforeRemote();
                return [{ stream_id: 1, name: 'Synthetic live' }];
            }
        );

        const task = store.initializeContent('live', accountActive.promise);
        await waitForCondition(() => store.liveStreams().length === 1);
        expect(store.contentLoadStateByType().live).toBe('ready');

        accountActive.resolve(false);
        await task;

        expect(dataSource.getContent.mock.calls.map((call) => call[2])).toEqual(
            ['live', 'movie']
        );
        expect(store.isContentInitialized()).toBe(false);
        expect(store.contentLoadStateByType().vod).toBe('error');
        expect(store.contentInitBlockReason()).toBe('error');
    });

    it('publishes each type only after completion is persisted and before starting the next type', async () => {
        const completed = createDeferred<boolean>();
        const live = [{ stream_id: 1, name: 'Synthetic live' }];
        const movie = [{ stream_id: 2, name: 'Synthetic movie' }];
        const series = [{ series_id: 3, name: 'Synthetic series' }];
        dataSource.getContent.mockImplementation(
            (_playlist, _credentials, type) => {
                if (type === 'live') return Promise.resolve(live);
                if (type === 'movie') {
                    expect(store.liveStreams()).toEqual(live);
                    return Promise.resolve(movie);
                }
                expect(store.vodStreams()).toEqual(movie);
                return Promise.resolve(series);
            }
        );
        databaseService.setXtreamImportStatus.mockImplementation(
            (_playlist, type, status) =>
                type === 'live' && status === 'completed'
                    ? completed.promise
                    : Promise.resolve(true)
        );
        const task = store.initializeContent();
        await waitForCondition(() =>
            databaseService.setXtreamImportStatus.mock.calls.some(
                ([, type, status]) => type === 'live' && status === 'completed'
            )
        );
        expect(dataSource.getContent.mock.calls.map((call) => call[2])).toEqual(
            ['live']
        );
        expect(store.liveStreams()).toEqual([]);
        completed.resolve(true);
        await task;
        expect(dataSource.getContent.mock.calls.map((call) => call[2])).toEqual(
            ['live', 'movie', 'series']
        );
        expect(
            databaseService.setXtreamImportStatus.mock.calls
                .filter(([, , status]) => status === 'completed')
                .map(([, type]) => type)
        ).toEqual(['live', 'movie', 'series']);
        expect(store.liveStreams()).toEqual(live);
        expect(store.vodStreams()).toEqual(movie);
        expect(store.vodStreamsPlaylistId()).toBe('playlist-1');
        expect(store.serialStreams()).toEqual(series);
        expect(store.isContentInitialized()).toBe(true);
    });

    it('defers lock-driven category reloads until the active import finishes', async () => {
        const content = createDeferred<[]>();
        dataSource.getContent.mockReturnValueOnce(content.promise);
        dataSource.getCategories.mockResolvedValue([{ category_id: 'old' }]);
        const task = store.initializeContent();
        await waitForCondition(
            () => dataSource.getContent.mock.calls.length === 1
        );
        store.withholdCatalog();
        dataSource.getCategories.mockResolvedValue([
            { category_id: 'filtered' },
        ]);
        await store.reloadCategories();
        const callsDuringImport = dataSource.getCategories.mock.calls.length;
        content.resolve([]);
        await task;
        expect(callsDuringImport).toBe(3);
        expect(dataSource.getCategories).toHaveBeenCalledTimes(6);
        expect(store.liveCategories()).toEqual([{ category_id: 'filtered' }]);
        expect(store.isContentInitialized()).toBe(true);
    });

    it('aborts data-source work before acknowledging cancellation', async () => {
        const content = createDeferred<[]>();
        let signal: AbortSignal | undefined;
        dataSource.getContent.mockImplementation(
            (
                _p,
                _c,
                _t,
                _progress,
                _total,
                options: XtreamOperationOptions
            ) => {
                signal = options.signal;
                return content.promise;
            }
        );
        const task = store.initializeContent();
        await waitForCondition(
            () => dataSource.getContent.mock.calls.length === 1
        );
        await store.cancelImport();
        const aborted = signal?.aborted;
        content.resolve([]);
        await task;
        expect(aborted).toBe(true);
        expect(databaseService.setXtreamImportStatus).not.toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            'completed'
        );
    });

    it('retains the busy hold and postpones cleanup until sibling category requests settle', async () => {
        const failed = createDeferred<[]>();
        const slow = createDeferred<[]>();
        dataSource.getCategories.mockImplementation(
            (_p, _c, type, options: XtreamOperationOptions) => {
                options.onPhaseChange?.('loading-categories');
                return type === 'live' ? failed.promise : slow.promise;
            }
        );
        let settled = false;
        const task = store.initializeContent().then(() => {
            settled = true;
        });
        await waitForCondition(
            () => dataSource.getCategories.mock.calls.length === 3
        );
        failed.reject(new Error('Synthetic provider failure'));
        await waitForCondition(
            () => settled || api.cancelSession.mock.calls.length > 0
        );
        const heldWhilePending = TestBed.inject(SourceActivityService).isBusy(
            'playlist-1'
        );
        const cleanupWhilePending =
            databaseService.clearXtreamImportCache.mock.calls.length;
        const settledWhilePending = settled;
        slow.resolve([]);
        await task;
        expect(settledWhilePending).toBe(false);
        expect(heldWhilePending).toBe(true);
        expect(cleanupWhilePending).toBe(0);
        expect(store.contentInitBlockReason()).toBe('error');
        expect(databaseService.clearXtreamImportCache).toHaveBeenCalledTimes(3);
    });

    it.each([
        ['get_vod_streams', 'movie-list-too-large'],
        ['get_live_streams', 'error'],
    ])(
        'identifies the device movie list limit only for VOD (%s)',
        async (action, reason) => {
            dataSource.getContent.mockRejectedValueOnce(
                Object.assign(new Error('Synthetic device limit'), {
                    action,
                    code: 'ERR_RESPONSE_TOO_LARGE',
                })
            );
            await store.initializeContent();
            expect(store.contentInitBlockReason()).toBe(reason);
        }
    );

    it('records the size limit as the reason a catalog import was blocked', async () => {
        dataSource.getContent.mockRejectedValueOnce(
            Object.assign(new Error('Synthetic provider failure'), {
                code: 'PROVIDER_RESPONSE_TOO_LARGE',
            })
        );

        await store.initializeContent();

        expect(store.contentInitBlockReason()).toBe('response-too-large');
        expect(store.isImporting()).toBe(false);
    });

    it('loads categories and content independently without opening an import session', async () => {
        dataSource.getCategories.mockImplementation(
            (_p, _c, _type, options) => {
                options.onPhaseChange('loading-cached');
                return Promise.resolve([{ category_id: 'cached' }]);
            }
        );
        dataSource.getContent.mockImplementation(
            (_p, _c, _type, _progress, _total, options) => {
                options.onPhaseChange('loading-cached');
                options.onEvent({
                    operation: 'save-content',
                    status: 'completed',
                });
                return Promise.resolve([]);
            }
        );
        await store.fetchAllCategories();
        await store.fetchAllContent();
        expect(store.liveCategories()).toEqual([{ category_id: 'cached' }]);
        expect(dataSource.getContent).toHaveBeenCalledTimes(3);
        expect(store.isLoadingContent()).toBe(false);
        expect(store.activeImportSessionId()).toBeNull();
        expect(api.cancelSession).not.toHaveBeenCalled();
    });

    it('settles a failed independent category read without cancelling an import session', async () => {
        dataSource.getCategories.mockRejectedValueOnce(
            new Error('Synthetic provider failure')
        );
        await expect(store.fetchAllCategories()).rejects.toThrow(
            'Synthetic provider failure'
        );
        expect(api.cancelSession).not.toHaveBeenCalled();
        expect(store.isLoadingCategories()).toBe(false);
    });

    it.each(['live', 'movie', 'series'])(
        'ignores late %s progress and phase events after cancellation',
        async (type) => {
            const pending = createDeferred<[]>();
            let callbacks: XtreamOperationOptions | undefined;
            dataSource.getContent.mockImplementation(
                (_p, _c, requestedType, _progress, _total, options) => {
                    if (requestedType !== type) return Promise.resolve([]);
                    callbacks = options;
                    return pending.promise;
                }
            );
            const task = store.initializeContent();
            await waitForCondition(() => callbacks !== undefined);
            await store.cancelImport();
            pending.resolve([]);
            await task;
            callbacks?.onEvent?.({
                operation: 'save-content',
                operationId: 'late',
                status: 'progress',
                phase: 'saving-content',
                current: 1,
                total: 10,
            });
            callbacks?.onPhaseChange?.('saving-content');
            expect(store.isImporting()).toBe(false);
            expect(store.importPhase()).toBeNull();
            expect(store.activeImportOperationIds()).toEqual([]);
        }
    );

    it('ignores category phase callbacks after their session has terminated', async () => {
        let latePhase: XtreamOperationOptions['onPhaseChange'];
        dataSource.getCategories.mockImplementation(
            (_p, _c, type, options: XtreamOperationOptions) => {
                if (type === 'vod') latePhase = options.onPhaseChange;
                options.onPhaseChange?.('loading-categories');
                return type === 'live'
                    ? Promise.reject(new Error('Synthetic provider failure'))
                    : Promise.resolve([]);
            }
        );
        await store.initializeContent();
        latePhase?.('saving-categories');
        expect(store.isImporting()).toBe(false);
        expect(store.importPhase()).toBeNull();
        expect(store.activeImportSessionId()).toBeNull();
    });
});
