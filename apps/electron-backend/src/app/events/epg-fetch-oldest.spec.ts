const getDatabase = jest.fn();
const epgSearchWorkerRequest = jest.fn();

jest.mock('../database/connection', () => ({
    getDatabase: (...args: unknown[]) => getDatabase(...args),
}));

jest.mock('../services/database-worker-client', () => ({
    epgSearchWorkerClient: {
        request: (...args: unknown[]) => epgSearchWorkerRequest(...args),
    },
}));

jest.mock('./epg-worker.service', () => ({
    epgWorkerService: { markFetchedUrl: jest.fn() },
}));

describe('checkEpgFreshness oldest programme reads', () => {
    beforeEach(() => {
        jest.resetModules();
        getDatabase.mockReset();
        epgSearchWorkerRequest.mockReset();
        getDatabase.mockResolvedValue({
            $client: { name: '/tmp/synthetic-epg.db' },
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: async () => [
                            { updatedAt: new Date().toISOString() },
                        ],
                    }),
                }),
            }),
        });
    });

    it('batches the opt-in scan through the EPG search worker', async () => {
        const { checkEpgFreshness } = await import('./epg-fetch.service');
        epgSearchWorkerRequest.mockResolvedValue({
            'source-a': '2026-11-25T10:00:00.000Z',
            'source-b': null,
        });

        const skipped = await checkEpgFreshness(['source-a', 'source-b'], 12);
        expect(epgSearchWorkerRequest).not.toHaveBeenCalled();
        expect(skipped.oldestProgrammeStartByUrl).toEqual({});

        const result = await checkEpgFreshness(
            ['source-a', 'source-b'],
            12,
            true
        );

        expect(epgSearchWorkerRequest).toHaveBeenCalledTimes(1);
        expect(epgSearchWorkerRequest).toHaveBeenCalledWith(
            'DB_GET_OLDEST_EPG_PROGRAM_STARTS',
            { sourceUrls: ['source-a', 'source-b'] },
            { epgDatabasePath: '/tmp/synthetic-epg.db' }
        );
        expect(result.oldestProgrammeStartByUrl).toEqual({
            'source-a': '2026-11-25T10:00:00.000Z',
            'source-b': null,
        });
    });

    it('keeps freshness usable when the read worker fails', async () => {
        const { checkEpgFreshness } = await import('./epg-fetch.service');
        epgSearchWorkerRequest.mockRejectedValue(
            new Error('worker unavailable')
        );

        const result = await checkEpgFreshness(['source-a'], 12, true);

        expect(result.freshUrls).toEqual(['source-a']);
        expect(result.oldestProgrammeStartByUrl).toEqual({ 'source-a': null });
    });

    it('does not start the worker for an empty source list', async () => {
        const { checkEpgFreshness } = await import('./epg-fetch.service');

        const result = await checkEpgFreshness([''], 12, true);

        expect(epgSearchWorkerRequest).not.toHaveBeenCalled();
        expect(result.oldestProgrammeStartByUrl).toEqual({});
    });
});

export {};
