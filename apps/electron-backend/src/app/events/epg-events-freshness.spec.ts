const getDatabase = jest.fn();

jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        getAppPath: () => '/mock/app.asar',
    },
    BrowserWindow: {
        getAllWindows: () => [],
    },
    dialog: {},
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('../services/store.service', () => ({
    TRUSTED_LOCAL_EPG_SOURCES: 'TRUSTED_LOCAL_EPG_SOURCES',
    store: { get: jest.fn(), set: jest.fn() },
}));

jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => getDatabase(...args),
}));

jest.mock('./epg-worker.service', () => ({
    epgWorkerService: { markFetchedUrl: jest.fn() },
}));

describe('EPG freshness IPC', () => {
    beforeEach(() => {
        jest.resetModules();
        getDatabase.mockReset();
        getDatabase.mockResolvedValue({
            $client: { name: '/tmp/synthetic-epg.db' },
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: async () => [
                            {
                                updatedAt: new Date(
                                    Date.now() - 2 * 60 * 60 * 1000
                                ).toISOString(),
                            },
                        ],
                    }),
                }),
            }),
        });
    });

    it('passes default and explicit freshness ages through the IPC handler', async () => {
        const { ipcMain } = await import('electron');
        const { default: EpgEvents } = await import('./epg.events');
        EpgEvents.bootstrapEpgEvents();
        const handler = (ipcMain.handle as jest.Mock).mock.calls.find(
            ([channel]) => channel === 'EPG_CHECK_FRESHNESS'
        )?.[1];
        expect(handler).toBeDefined();

        const defaultAge = await handler({}, { urls: ['shared-source'] });
        const explicitAge = await handler(
            {},
            {
                urls: ['shared-source'],
                maxAgeHours: 1,
                includeOldestProgrammeStart: false,
            }
        );

        expect(defaultAge.freshUrls).toEqual(['shared-source']);
        expect(explicitAge.staleUrls).toEqual(['shared-source']);
        expect(explicitAge.oldestProgrammeStartByUrl).toEqual({});
    });
});

export {};
