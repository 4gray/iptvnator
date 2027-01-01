import {
    EPG_READ_WORKER_DISABLE_ENV,
    readCurrentProgramsBatch,
} from './epg-current-programs-read';

const request = jest.fn();
const getCurrentProgramsBatch = jest.fn();
const getDatabase = jest.fn();

jest.mock('../services/epg-read-worker-client', () => ({
    epgReadWorkerClient: {
        request: (...args: unknown[]) => request(...args),
    },
}));
jest.mock('./epg-query.main', () => ({
    epgQueryService: {
        getCurrentProgramsBatch: (...args: unknown[]) =>
            getCurrentProgramsBatch(...args),
    },
}));
jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => getDatabase(...args),
}));

describe('readCurrentProgramsBatch', () => {
    const options = { sourceUrls: ['https://guide.example.com/epg.xml'] };
    const fromWorker = { 'synthetic.news': null };
    const fromMain = { 'synthetic.news': null, main: null };

    beforeEach(() => {
        jest.resetAllMocks();
        delete process.env[EPG_READ_WORKER_DISABLE_ENV];
        getDatabase.mockResolvedValue({ $client: { name: '/data/guide.db' } });
        request.mockResolvedValue(fromWorker);
        getCurrentProgramsBatch.mockResolvedValue(fromMain);
        jest.spyOn(console, 'error').mockImplementation();
    });

    afterEach(() => {
        delete process.env[EPG_READ_WORKER_DISABLE_ENV];
        jest.restoreAllMocks();
    });

    it('reads on the read-only worker with the migrated database file', async () => {
        await expect(
            readCurrentProgramsBatch(['synthetic.news'], options)
        ).resolves.toBe(fromWorker);

        expect(request).toHaveBeenCalledWith(
            'DB_GET_CURRENT_EPG_PROGRAMS',
            { channelIds: ['synthetic.news'], options },
            { epgDatabasePath: '/data/guide.db' }
        );
        expect(getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('falls back to the main connection when the worker cannot answer', async () => {
        request.mockRejectedValue(new Error('Database worker shut down'));

        await expect(
            readCurrentProgramsBatch(['synthetic.news'], options)
        ).resolves.toBe(fromMain);

        expect(getCurrentProgramsBatch).toHaveBeenCalledWith(
            ['synthetic.news'],
            options
        );
    });

    it('stays on the main connection behind the kill switch', async () => {
        process.env[EPG_READ_WORKER_DISABLE_ENV] = '1';

        await expect(
            readCurrentProgramsBatch(['synthetic.news'], options)
        ).resolves.toBe(fromMain);

        expect(request).not.toHaveBeenCalled();
    });

    it('does not start a worker for an empty list', async () => {
        await readCurrentProgramsBatch([]);

        expect(request).not.toHaveBeenCalled();
        expect(getCurrentProgramsBatch).toHaveBeenCalledWith([], undefined);
    });
});
