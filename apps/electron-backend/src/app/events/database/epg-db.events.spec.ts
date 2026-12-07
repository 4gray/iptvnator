const getDatabase = jest.fn();
const request = jest.fn();
const writeWorkerRequest = jest.fn();
const epgDatabasePath = '/synthetic/profile/iptvnator.db';
const database = { $client: { name: epgDatabasePath } };

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('../../database/connection', () => ({
    getDatabase: (...args: unknown[]) => getDatabase(...args),
}));

jest.mock('../../services/database-worker-client', () => ({
    databaseWorkerClient: { request: writeWorkerRequest },
    epgSearchWorkerClient: {
        request: (...args: unknown[]) => request(...args),
    },
}));

function getRegisteredChannels(): string[] {
    const { ipcMain } = jest.requireMock('electron') as {
        ipcMain: { handle: jest.Mock };
    };
    return (
        ipcMain.handle.mock.calls as Array<
            [string, (...args: unknown[]) => unknown]
        >
    ).map(([registeredChannel]) => registeredChannel);
}

function getIpcMainHandler(channel: string): (...args: unknown[]) => unknown {
    const { ipcMain } = jest.requireMock('electron') as {
        ipcMain: { handle: jest.Mock };
    };
    const calls = ipcMain.handle.mock.calls as Array<
        [string, (...args: unknown[]) => unknown]
    >;
    const match = calls.find(
        ([registeredChannel]) => registeredChannel === channel
    );

    if (!match) {
        throw new Error(`Missing ipcMain handler for ${channel}`);
    }

    return match[1];
}

describe('epg-db.events', () => {
    beforeEach(async () => {
        jest.resetModules();
        getDatabase.mockReset().mockResolvedValue(database);
        request.mockReset();
        writeWorkerRequest.mockReset();
        const { ipcMain } = jest.requireMock('electron') as {
            ipcMain: { handle: jest.Mock };
        };
        ipcMain.handle.mockClear();

        await import('./epg-db.events');
    });

    it('registers only the programme-search channel', () => {
        // Every other EPG persistence/lookup path lives in the EPG worker and
        // epg-query.service.ts; the removed EPG_DB_* handlers must not return.
        expect(getRegisteredChannels()).toEqual(['DB_SEARCH_EPG_PROGRAMS']);
    });

    it('returns an empty result for a blank search term without querying', async () => {
        await expect(
            getIpcMainHandler('DB_SEARCH_EPG_PROGRAMS')({}, '   ')
        ).resolves.toEqual([]);

        expect(getDatabase).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
    });

    it('uses the dedicated read-only worker after the schema is ready', async () => {
        let openSchema!: () => void;
        getDatabase.mockReturnValue(
            new Promise<typeof database>((resolve) => {
                openSchema = () => resolve(database);
            })
        );
        request.mockResolvedValue([{ title: 'Synthetic Bulletin' }]);

        const result = getIpcMainHandler('DB_SEARCH_EPG_PROGRAMS')(
            {},
            '  news  ',
            25
        );
        expect(request).not.toHaveBeenCalled();
        openSchema();
        await expect(result).resolves.toEqual([
            { title: 'Synthetic Bulletin' },
        ]);
        expect(request).toHaveBeenCalledWith(
            'DB_SEARCH_EPG_PROGRAMS',
            { term: 'news', limit: 25 },
            { epgDatabasePath }
        );
        expect(writeWorkerRequest).not.toHaveBeenCalled();
    });

    it('preserves the default search limit', async () => {
        request.mockResolvedValue([]);
        await getIpcMainHandler('DB_SEARCH_EPG_PROGRAMS')({}, 'news');
        expect(request).toHaveBeenCalledWith(
            'DB_SEARCH_EPG_PROGRAMS',
            { term: 'news', limit: 50 },
            { epgDatabasePath }
        );
    });
});
