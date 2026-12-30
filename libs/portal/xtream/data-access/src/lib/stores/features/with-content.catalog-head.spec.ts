import { TestBed } from '@angular/core/testing';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    PENDING_RESTORE_STATE,
    TEST_PLAYLIST,
    waitForCondition,
} from './with-content.feature.spec-helpers';
import { invalidateSourceVerification } from '@iptvnator/services/source-sync/connection';
import { afterCatalogHeadPaint } from './with-content.catalog-head';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const TestContentStore = createContentTestStore(() =>
    Promise.resolve('active' as PortalStatusType)
);

const FIRST_PAGE = [
    { id: 2, xtream_id: 20, title: 'Synthetic Film 2', category_id: 5 },
    { id: 1, xtream_id: 10, title: 'Synthetic Film 1', category_id: 5 },
];
const WHOLE_LIST = [
    ...FIRST_PAGE,
    { id: 3, xtream_id: 30, title: 'Synthetic Film 3', category_id: 5 },
];

/** The saved list of a movie or series section is preceded by its first page. */
describe('withContent catalog first page', () => {
    let store: InstanceType<typeof TestContentStore>;
    let movies: ReturnType<typeof createDeferred<unknown[]>>;
    let dataSource: {
        getCategories: jest.Mock;
        getContent: jest.Mock;
        getContentHead?: jest.Mock;
        restoreUserData: jest.Mock;
    };
    let pendingRestoreService: ReturnType<
        typeof createPendingRestoreServiceMock
    >;

    function configure(): void {
        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                pendingRestoreService,
                databaseService: {
                    createOperationId: jest
                        .fn()
                        .mockReturnValue('synthetic-operation'),
                    setXtreamImportStatus: jest.fn().mockResolvedValue(true),
                    clearXtreamImportCache: jest.fn().mockResolvedValue(true),
                    supportsDbOperationCancellation: () => false,
                },
                xtreamApiService: { cancelSession: jest.fn() },
                dataService: { sendIpcEvent: jest.fn() },
            }),
        });
        store = TestBed.inject(TestContentStore);
    }

    const listReads = (type: string) =>
        dataSource.getContent.mock.calls.filter((call) => call[2] === type);

    beforeEach(() => {
        localStorage.clear();
        movies = createDeferred<unknown[]>();
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getContent: jest.fn((_id, _credentials, type) =>
                type === 'movie' ? movies.promise : Promise.resolve([])
            ),
            getContentHead: jest.fn((_id, type) =>
                Promise.resolve(type === 'movie' ? FIRST_PAGE : [])
            ),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        pendingRestoreService = createPendingRestoreServiceMock();
    });

    afterEach(() => localStorage.clear());

    it('publishes the first page of the open section before its list is read', async () => {
        configure();
        const loading = store.initializeContent('vod');

        await waitForCondition(() => store.catalogHead() !== null);
        expect(dataSource.getContentHead).toHaveBeenCalledWith(
            TEST_PLAYLIST.id,
            'movie',
            50
        );
        expect(store.catalogHead()).toEqual({
            playlistId: TEST_PLAYLIST.id,
            type: 'vod',
            items: FIRST_PAGE,
            categorySelectionOwnerStamp: expect.any(String),
        });
        // The list read waits for the frame that shows the page.
        expect(listReads('movie')).toHaveLength(0);
        expect(store.contentLoadStateByType().vod).toBe('loading');

        await waitForCondition(() => listReads('movie').length === 1, 200);
        movies.resolve(WHOLE_LIST);
        await loading;

        expect(store.catalogHead()).toBeNull();
        expect(store.vodStreams()).toEqual(WHOLE_LIST);
        expect(store.contentLoadStateByType().vod).toBe('ready');
        // Series are asked the same way, live never.
        expect(
            dataSource.getContentHead?.mock.calls.map((call) => call[1])
        ).toEqual(['movie', 'series']);
    });

    it('reads the list at once when the saved list has no first page', async () => {
        dataSource.getContentHead = jest.fn().mockResolvedValue([]);
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');

        expect(store.catalogHead()).toBeNull();
        expect(store.vodStreams()).toEqual(WHOLE_LIST);
    });

    it('loads the list when the first page cannot be read', async () => {
        dataSource.getContentHead = jest
            .fn()
            .mockRejectedValue(new Error('synthetic read failure'));
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');

        expect(store.catalogHead()).toBeNull();
        expect(store.vodStreams()).toEqual(WHOLE_LIST);
        expect(store.contentInitBlockReason()).toBeNull();
        // Once for the movie list and once for the series list.
        expect(warn.mock.calls.map((call) => call[1])).toEqual([
            'Catalog first page was not read',
            'Catalog first page was not read',
        ]);
        warn.mockRestore();
    });

    it('loads the list from a source without the read', async () => {
        delete dataSource.getContentHead;
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');

        expect(store.vodStreams()).toEqual(WHOLE_LIST);
    });

    it('asks for no first page behind the kill switch', async () => {
        localStorage.setItem('iptvnator.xtreamCatalogHead', 'off');
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');

        expect(dataSource.getContentHead).not.toHaveBeenCalled();
        expect(store.vodStreams()).toEqual(WHOLE_LIST);
    });

    it('asks for one when the kill switch cannot be read', async () => {
        const getItem = jest
            .spyOn(Storage.prototype, 'getItem')
            .mockImplementation(() => {
                throw new Error('synthetic storage failure');
            });
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');
        getItem.mockRestore();

        expect(dataSource.getContentHead).toHaveBeenCalled();
    });

    it('asks for no first page while parked favorites wait for the import', async () => {
        pendingRestoreService.getOrThrow.mockReturnValue(PENDING_RESTORE_STATE);
        configure();
        movies.resolve(WHOLE_LIST);

        await store.initializeContent('vod');

        expect(dataSource.getContentHead).not.toHaveBeenCalled();
    });

    it('drops a first page that arrives after another source was opened', async () => {
        const page = createDeferred<unknown[]>();
        dataSource.getContentHead = jest.fn(() => page.promise);
        configure();
        const loading = store.initializeContent('vod');
        await waitForCondition(
            () => dataSource.getContentHead?.mock.calls.length === 1
        );

        store.switchPlaylist('synthetic-other-source');
        page.resolve(FIRST_PAGE);
        movies.resolve(WHOLE_LIST);
        await loading.catch(() => undefined);

        expect(store.catalogHead()).toBeNull();
    });

    it('drops a provisional producer response when the source verification is revoked during IPC', async () => {
        const page = createDeferred<unknown[]>();
        dataSource.getContentHead = jest.fn(() => page.promise);
        configure();
        const loading = store.initializeContent('vod');
        await waitForCondition(
            () => dataSource.getContentHead?.mock.calls.length === 1
        );
        invalidateSourceVerification();
        page.resolve(FIRST_PAGE);
        movies.resolve(WHOLE_LIST);
        await loading;
        expect(store.catalogHead()).toBeNull();
        expect(store.vodStreams()).toEqual(WHOLE_LIST);
    });

    it('withholds the first page with the rest of the catalog when the lock changes', async () => {
        configure();
        const loading = store.initializeContent('vod');
        await waitForCondition(() => store.catalogHead() !== null);

        store.withholdCatalog();

        expect(store.catalogHead()).toBeNull();
        movies.resolve(WHOLE_LIST);
        await loading;
    });

    it('drops a first page read before the lock changed', async () => {
        const page = createDeferred<unknown[]>();
        dataSource.getContentHead = jest.fn(() => page.promise);
        configure();
        const loading = store.initializeContent('vod');
        await waitForCondition(
            () => dataSource.getContentHead?.mock.calls.length === 1
        );

        store.withholdCatalog();
        page.resolve(FIRST_PAGE);
        movies.resolve(WHOLE_LIST);
        await loading;

        expect(store.catalogHead()).toBeNull();
    });

    it('forgets the first page when a new load of the catalog starts', async () => {
        configure();
        const loading = store.initializeContent('vod');
        await waitForCondition(() => store.catalogHead() !== null);

        store.prepareContentLoading('vod');

        expect(store.catalogHead()).toBeNull();
        movies.resolve(WHOLE_LIST);
        await loading;
    });
});

describe('afterCatalogHeadPaint', () => {
    const frames = globalThis.requestAnimationFrame;

    afterEach(() => {
        globalThis.requestAnimationFrame = frames;
        jest.useRealTimers();
    });

    async function settledAfter(ms: number): Promise<boolean> {
        let settled = false;
        void afterCatalogHeadPaint().then(() => (settled = true));
        await jest.advanceTimersByTimeAsync(ms);
        return settled;
    }

    it.each([
        ['a window that draws no frames', () => 0],
        ['a runtime without frames', undefined],
    ])('stops waiting after a tenth of a second in %s', async (_, frame) => {
        jest.useFakeTimers();
        globalThis.requestAnimationFrame =
            frame as typeof requestAnimationFrame;

        expect(await settledAfter(99)).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        await expect(settledAfter(100)).resolves.toBe(true);
    });

    it('resolves in the task after the frame', async () => {
        jest.useFakeTimers();
        let draw: FrameRequestCallback = () => undefined;
        globalThis.requestAnimationFrame = (callback) => {
            draw = callback;
            return 1;
        };
        let settled = false;
        void afterCatalogHeadPaint().then(() => (settled = true));

        await jest.advanceTimersByTimeAsync(20);
        expect(settled).toBe(false);
        draw(20);
        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(0);
        expect(settled).toBe(true);
    });
});
