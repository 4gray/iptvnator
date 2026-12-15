import {
    getHandler,
    mockGetDatabase,
    mockPauseDownload,
    mockResumeDownloadRequest,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

/**
 * Failing download handlers log through the shared redacting logger under
 * the `[Downloads]` scope and still reject, so the renderer sees the error.
 */
describe('downloads events: failures', () => {
    let consoleError: jest.SpyInstance;

    beforeEach(async () => {
        await setupDownloadsEventsHarness();
        consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        jest.spyOn(console, 'info').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it.each([
        {
            channel: 'DOWNLOADS_PAUSE',
            arrange: () =>
                mockPauseDownload.mockRejectedValue(new Error('pause broke')),
            args: [42],
            message: 'Error pausing download:',
        },
        {
            channel: 'DOWNLOADS_RESUME',
            arrange: () =>
                mockResumeDownloadRequest.mockRejectedValue(
                    new Error('resume broke')
                ),
            args: [42, '/downloads'],
            message: 'Error resuming download:',
        },
        {
            channel: 'DOWNLOADS_GET_LIST',
            arrange: () =>
                mockGetDatabase.mockRejectedValue(new Error('db broke')),
            args: [],
            message: 'Error getting download list:',
        },
        {
            channel: 'DOWNLOADS_GET',
            arrange: () =>
                mockGetDatabase.mockRejectedValue(new Error('db broke')),
            args: [42],
            message: 'Error getting download:',
        },
    ])(
        '$channel logs a scoped error and rethrows',
        async ({ channel, arrange, args, message }) => {
            arrange();

            await expect(getHandler(channel)(null, ...args)).rejects.toThrow(
                'broke'
            );

            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads]',
                message,
                expect.objectContaining({
                    message: expect.stringContaining('broke'),
                })
            );
        }
    );

    it.each([
        {
            channel: 'DOWNLOADS_START',
            module: './download-requests',
            fn: 'startDownloadRequest',
            args: [{ title: 'Movie' }],
            message: 'Error enqueuing download:',
        },
        {
            channel: 'DOWNLOADS_RETRY',
            module: './download-requests',
            fn: 'retryDownloadRequest',
            args: [42, '/downloads'],
            message: 'Error retrying download:',
        },
        {
            channel: 'DOWNLOADS_CANCEL',
            module: './download-runtime',
            fn: 'cancelDownload',
            args: [42],
            message: 'Error canceling download:',
        },
    ])(
        '$channel logs a scoped error and rethrows',
        async ({ channel, module, fn, args, message }) => {
            const mocked = (await import(module)) as Record<string, jest.Mock>;
            mocked[fn].mockRejectedValue(new Error(`${fn} broke`));

            await expect(getHandler(channel)(null, ...args)).rejects.toThrow(
                'broke'
            );

            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads]',
                message,
                expect.objectContaining({ message: `${fn} broke` })
            );
        }
    );

    it('redacts credentials in a failure before logging it', async () => {
        mockPauseDownload.mockRejectedValue(
            new Error('GET http://user:hunter2@example.com/movie.mp4 failed')
        );

        await expect(getHandler('DOWNLOADS_PAUSE')(null, 42)).rejects.toThrow(
            'hunter2'
        );

        expect(JSON.stringify(consoleError.mock.calls)).not.toContain(
            'hunter2'
        );
    });
});
