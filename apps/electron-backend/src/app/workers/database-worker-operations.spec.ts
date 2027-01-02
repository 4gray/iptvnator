import type { WorkerOperationContext } from './database-worker-operation-context';
import {
    executeWorkerOperation,
    WORKER_OPERATIONS,
} from './database-worker-operations';
import type { DbWorkerRequestMessage } from './database-worker.types';

/** Every export of a mocked module is a function that records its name. */
const mockCalls: string[] = [];
const mockResult = { count: 1 };
function mockModule(): Record<string, unknown> {
    return new Proxy(
        {},
        {
            get: (_target, key) => {
                if (key === '__esModule') return true;
                if (typeof key !== 'string') return undefined;
                return (...args: unknown[]) => {
                    mockCalls.push(key);
                    void args;
                    return mockResult;
                };
            },
        }
    );
}

jest.mock('./database.worker-connection', () => mockModule());
jest.mock('../database/operations/activity-local.operations', () =>
    mockModule()
);
jest.mock('../database/operations/category.operations', () => mockModule());
jest.mock('../database/operations/content-metadata.operations', () =>
    mockModule()
);
jest.mock('../database/operations/content.operations', () => mockModule());
jest.mock('../database/operations/epg-current-programs.operations', () =>
    mockModule()
);
jest.mock('../database/operations/epg-oldest-programs.operations', () =>
    mockModule()
);
jest.mock('../database/operations/epg-airings.operations', () => mockModule());
jest.mock('../database/operations/epg-search.operations', () => mockModule());
jest.mock('../database/operations/favorites-local.operations', () =>
    mockModule()
);
jest.mock('../database/operations/favorites.operations', () => mockModule());
jest.mock('../database/operations/history-local.operations', () =>
    mockModule()
);
jest.mock('../database/operations/playback-position.operations', () =>
    mockModule()
);
jest.mock('../database/operations/playlist-migration.operations', () =>
    mockModule()
);
jest.mock('../database/operations/playlist-server-timezone.operations', () =>
    mockModule()
);
jest.mock('../database/operations/playlist.operations', () => mockModule());
jest.mock('../database/operations/recently-viewed.operations', () =>
    mockModule()
);
jest.mock('../database/operations/sports-guide.operations', () => mockModule());
jest.mock('../database/operations/stalker-catalog.operations', () =>
    mockModule()
);
jest.mock('../database/operations/stalker-catalog-item.operations', () =>
    mockModule()
);
jest.mock('../database/operations/stalker-catalog-search.operations', () =>
    mockModule()
);
jest.mock('../database/operations/standalone-category-selection', () =>
    mockModule()
);
jest.mock('../database/operations/xtream-raw-category-evidence', () =>
    mockModule()
);
jest.mock('../database/operations/standalone-sources.operations', () =>
    mockModule()
);
jest.mock('../database/operations/title-match.operations', () => mockModule());
jest.mock('../database/operations/live-channel-copies.operations', () =>
    mockModule()
);
jest.mock('../database/operations/stream-passport.operations', () =>
    mockModule()
);
jest.mock('../database/operations/title-sources.operations', () =>
    mockModule()
);
jest.mock('../database/operations/tmdb.operations', () => mockModule());
jest.mock('../database/operations/vod-source-pin.operations', () =>
    mockModule()
);
jest.mock('../database/operations/xtream-catalog-state', () => mockModule());
jest.mock('../database/operations/xtream.operations', () => mockModule());

const controller = {
    control: {
        checkpoint: async () => undefined,
        onProgress: async () => undefined,
    },
    emitStarted: jest.fn(),
    emitCompleted: jest.fn(),
    emitCancelled: jest.fn(),
    emitError: jest.fn(),
    cleanup: jest.fn(),
};

function context(
    operation: string,
    track = jest.fn(
        (_config: unknown, handler: (c: typeof controller) => unknown) =>
            handler(controller)
    )
): WorkerOperationContext & { track: jest.Mock } {
    return {
        db: {} as WorkerOperationContext['db'],
        message: {
            requestId: 'request-1',
            operation,
            payload: {
                playlistId: 'playlist-1',
                operationId: 'operation-1',
                streams: [],
                items: [],
                playlists: [],
                categories: [],
                favorites: [],
                recentlyViewed: [],
            },
        } as unknown as DbWorkerRequestMessage,
        performanceCapture: null,
        track: track as unknown as WorkerOperationContext['track'] & jest.Mock,
    };
}

describe('database worker operation table', () => {
    beforeEach(() => mockCalls.splice(0));

    it.each(Object.keys(WORKER_OPERATIONS))(
        '%s runs one database operation',
        async (operation) => {
            const run = context(operation);
            await executeWorkerOperation(run);
            expect(mockCalls.length).toBeGreaterThan(0);
        }
    );

    it('runs tracked operations through the worker runner', async () => {
        const run = context('DB_SAVE_CONTENT');
        await expect(executeWorkerOperation(run)).resolves.toBe(mockResult);
        expect(run.track).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'request-1',
                operationId: 'operation-1',
                playlistId: 'playlist-1',
            }),
            expect.any(Function),
            undefined
        );
        expect(controller.emitCompleted).toHaveBeenCalled();
    });

    it('resolves unknown and inherited operation names to undefined', () => {
        expect(executeWorkerOperation(context('DB_NOPE'))).toBeUndefined();
        expect(executeWorkerOperation(context('toString'))).toBeUndefined();
        expect(mockCalls).toEqual([]);
    });
});
