import type { DatabaseStorageUsage } from '@iptvnator/shared/interfaces';

type IpcHandler = (...args: unknown[]) => unknown;

const mockHandlers = new Map<string, IpcHandler>();
const mockWorkerRequest = jest.fn();
const mockGetCacheSize = jest.fn();
const mockClearCache = jest.fn();
const mockOpenPath = jest.fn();
const mockGetDatabase = jest.fn();
const mockStatfs = jest.fn();

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn((channel: string, handler: IpcHandler) => {
            mockHandlers.set(channel, handler);
        }),
    },
    session: {
        defaultSession: {
            getCacheSize: () => mockGetCacheSize(),
            clearCache: () => mockClearCache(),
        },
    },
    shell: { openPath: (path: string) => mockOpenPath(path) },
}));

jest.mock('node:fs/promises', () => ({
    statfs: (path: string) => mockStatfs(path),
}));

jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: () => '/synthetic/data',
}));

jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
    },
}));

jest.mock('../database/connection', () => ({
    getDatabase: () => mockGetDatabase(),
}));

const database: DatabaseStorageUsage = {
    fileBytes: 5000,
    parts: [
        { kind: 'xtream', bytes: 4000, estimated: false, items: [] },
        { kind: 'db-free', bytes: 1000, estimated: false, items: [] },
    ],
};

describe('storage events', () => {
    const invoke = (channel: string) => {
        const handler = mockHandlers.get(channel);
        if (!handler) throw new Error(`Expected IPC handler for ${channel}`);
        return handler({});
    };

    beforeAll(async () => {
        await import('./storage.events');
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockGetDatabase.mockResolvedValue({});
        mockWorkerRequest.mockResolvedValue(database);
        mockGetCacheSize.mockResolvedValue(700);
        mockStatfs.mockResolvedValue({ bavail: 10, bsize: 4096 });
    });

    it('adds the image cache and free disk space to the database parts', async () => {
        await expect(invoke('STORAGE_GET_USAGE')).resolves.toEqual({
            measuredAt: expect.any(Number),
            databaseBytes: 5000,
            dataDirectory: '/synthetic/data',
            freeDiskBytes: 40960,
            parts: [
                ...database.parts,
                {
                    kind: 'image-cache',
                    bytes: 700,
                    estimated: false,
                    items: [],
                },
            ],
        });
        expect(mockWorkerRequest).toHaveBeenCalledWith(
            'DB_GET_STORAGE_USAGE',
            {}
        );
        // The worker never migrates: the schema must exist before it reads.
        expect(mockGetDatabase.mock.invocationCallOrder[0]).toBeLessThan(
            mockWorkerRequest.mock.invocationCallOrder[0]
        );
    });

    it('still answers when the cache size or the volume cannot be read', async () => {
        mockGetCacheSize.mockRejectedValue(new Error('synthetic'));
        mockStatfs.mockRejectedValue(new Error('synthetic'));

        await expect(invoke('STORAGE_GET_USAGE')).resolves.toMatchObject({
            freeDiskBytes: null,
            parts: expect.arrayContaining([
                expect.objectContaining({ kind: 'image-cache', bytes: 0 }),
            ]),
        });
    });

    it('clears the image cache and reports a failure instead of throwing', async () => {
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        mockClearCache.mockResolvedValueOnce(undefined);
        await expect(invoke('STORAGE_CLEAR_IMAGE_CACHE')).resolves.toEqual({
            success: true,
        });

        mockClearCache.mockRejectedValueOnce(new Error('synthetic failure'));
        await expect(invoke('STORAGE_CLEAR_IMAGE_CACHE')).resolves.toEqual({
            success: false,
            error: 'synthetic failure',
        });
        consoleError.mockRestore();
    });

    it('compacts through the database worker', async () => {
        const result = { status: 'compacted', beforeBytes: 9, afterBytes: 4 };
        mockWorkerRequest.mockResolvedValue(result);

        await expect(invoke('STORAGE_COMPACT_DATABASE')).resolves.toEqual(
            result
        );
        expect(mockWorkerRequest).toHaveBeenCalledWith(
            'DB_COMPACT_DATABASE',
            {}
        );
    });

    it('opens the data directory', async () => {
        mockOpenPath.mockResolvedValue('');

        await expect(invoke('STORAGE_REVEAL_DATA_DIRECTORY')).resolves.toEqual({
            success: true,
        });
        expect(mockOpenPath).toHaveBeenCalledWith('/synthetic/data');
    });
});
