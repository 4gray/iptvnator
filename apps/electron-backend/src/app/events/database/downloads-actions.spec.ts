import {
    expectManagedPathLookup,
    getHandler,
    MANAGED_PATH_STATE,
    mockBroadcastDownloadUpdate,
    mockLstat,
    mockLstatSync,
    mockManagedPath,
    mockOpenPath,
    mockPauseDownload,
    mockRedownloadMissingRequest,
    mockResumeDownloadRequest,
    mockShowItemInFolder,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';

describe('downloads events: pause, resume, and reveal', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    it.each([
        'cmd',
        'exe',
        'bat',
        'ps1',
        'lnk',
        'url',
        'html',
        'desktop',
        'mp4.exe',
    ])(
        'refuses OS playback of an existing managed .%s download',
        async (extension) => {
            mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockReturnValue({
                isFile: () => true,
                isSymbolicLink: () => false,
            });
            await expect(
                getHandler('DOWNLOADS_PLAY_FILE')(
                    null,
                    `/downloads/Movie.${extension}`
                )
            ).resolves.toEqual({
                error: 'Unsupported download media type',
                success: false,
            });
            expect(mockOpenPath).not.toHaveBeenCalled();
        }
    );

    it.each(['DOWNLOADS_PLAY_FILE', 'DOWNLOADS_REVEAL_FILE'])(
        'keeps %s responsive when a filesystem probe never answers',
        async (channel) => {
            jest.useFakeTimers();
            try {
                mockManagedPath(MANAGED_PATH_STATE.MANAGED);
                mockLstat.mockReturnValue(new Promise(() => undefined));
                mockLstatSync.mockImplementation(() => {
                    throw new Error(
                        'Synchronous filesystem access is forbidden'
                    );
                });
                const response = getHandler(channel)(
                    null,
                    '/downloads/slow-nas.mp4'
                );
                await jest.advanceTimersByTimeAsync(1001);
                await expect(response).resolves.toEqual({ success: true });
                expect(mockLstatSync).not.toHaveBeenCalled();
                expect(
                    channel === 'DOWNLOADS_PLAY_FILE'
                        ? mockOpenPath
                        : mockShowItemInFolder
                ).toHaveBeenCalledWith('/downloads/slow-nas.mp4');
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('maps a successful runtime pause to a success response', async () => {
        mockPauseDownload.mockResolvedValue(true);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_PAUSE')(null, 42)
            ).resolves.toEqual({ success: true });
        } finally {
            consoleLog.mockRestore();
        }

        expect(mockPauseDownload).toHaveBeenCalledWith(42);
    });

    it('maps an unknown pause target to an error response', async () => {
        mockPauseDownload.mockResolvedValue(false);
        const consoleLog = jest
            .spyOn(console, 'log')
            .mockImplementation(() => undefined);

        try {
            await expect(
                getHandler('DOWNLOADS_PAUSE')(null, 42)
            ).resolves.toEqual({
                error: 'Download not found in queue',
                success: false,
            });
        } finally {
            consoleLog.mockRestore();
        }
    });

    it('forwards resume requests with the download folder and returns the result', async () => {
        mockResumeDownloadRequest.mockResolvedValue({
            error: 'Can only resume paused downloads',
            success: false,
        });

        await expect(
            getHandler('DOWNLOADS_RESUME')(null, 42, '/downloads')
        ).resolves.toEqual({
            error: 'Can only resume paused downloads',
            success: false,
        });

        expect(mockResumeDownloadRequest).toHaveBeenCalledWith(
            42,
            '/downloads',
            expect.anything()
        );
    });

    it('forwards missing-file recovery by managed download id', async () => {
        mockRedownloadMissingRequest.mockResolvedValue({
            recovered: true,
            success: true,
        });

        await expect(
            getHandler('DOWNLOADS_REDOWNLOAD_MISSING')(null, 42)
        ).resolves.toEqual({
            recovered: true,
            success: true,
        });
        expect(mockRedownloadMissingRequest).toHaveBeenCalledWith(42);
        expect(mockBroadcastDownloadUpdate).toHaveBeenCalledTimes(1);
    });

    describe.each([
        {
            channel: 'DOWNLOADS_REVEAL_FILE',
            filePath: '/downloads/reveal-boundary.mp4',
            operation: 'reveal',
        },
        {
            channel: 'DOWNLOADS_PLAY_FILE',
            filePath: '/downloads/play-boundary.mp4',
            operation: 'play',
        },
    ])('$operation managed-path boundary', ({ channel, filePath }) => {
        it('rejects an unmanaged database path before accessing the filesystem', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.UNMANAGED);

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).not.toHaveBeenCalled();
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it('rejects a managed database path that is missing from disk', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockImplementation(() => {
                throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            });

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).toHaveBeenCalledTimes(1);
            expect(mockLstat).toHaveBeenCalledWith(filePath);
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it.each([
            [
                'directory',
                {
                    isFile: () => false,
                    isSymbolicLink: () => false,
                },
            ],
            [
                'symbolic link',
                {
                    isFile: () => true,
                    isSymbolicLink: () => true,
                },
            ],
        ])('rejects a managed %s', async (_label, stats) => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
            mockLstat.mockReturnValue(stats);

            await expect(getHandler(channel)(null, filePath)).resolves.toEqual({
                error: 'File not found',
                success: false,
            });

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).toHaveBeenCalledWith(filePath);
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });

        it('fails closed when the managed-path database query rejects', async () => {
            const lookup = mockManagedPath(MANAGED_PATH_STATE.ERROR);
            const consoleError = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);

            try {
                await expect(
                    getHandler(channel)(null, filePath)
                ).resolves.toEqual({
                    error: 'File not found',
                    success: false,
                });
                expect(consoleError).toHaveBeenCalledTimes(1);
                expect(consoleError).toHaveBeenCalledWith(
                    '[Downloads]',
                    'Error verifying managed download path:',
                    expect.objectContaining({
                        message: 'database unavailable',
                    })
                );
            } finally {
                consoleError.mockRestore();
            }

            expectManagedPathLookup(lookup, filePath);
            expect(mockLstat).not.toHaveBeenCalled();
            expect(mockOpenPath).not.toHaveBeenCalled();
            expect(mockShowItemInFolder).not.toHaveBeenCalled();
        });
    });

    it('reveals a managed file that exists on disk', async () => {
        const filePath = '/downloads/reveal-success.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });

        await expect(
            getHandler('DOWNLOADS_REVEAL_FILE')(null, filePath)
        ).resolves.toEqual({ success: true });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(1);
        expect(mockLstat).toHaveBeenCalledWith(filePath);
        expect(mockShowItemInFolder).toHaveBeenCalledTimes(1);
        expect(mockShowItemInFolder).toHaveBeenCalledWith(filePath);
        expect(mockOpenPath).not.toHaveBeenCalled();
    });

    it('waits for the native shell before reporting a managed file as played', async () => {
        const filePath = '/downloads/play-success.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        let resolveOpenPath!: (value: string) => void;
        const openPathResult = new Promise<string>((resolve) => {
            resolveOpenPath = resolve;
        });
        mockOpenPath.mockReturnValue(openPathResult);

        let responseSettled = false;
        const response = getHandler('DOWNLOADS_PLAY_FILE')(null, filePath).then(
            (result) => {
                responseSettled = true;
                return result;
            }
        );
        await new Promise<void>((resolve) => setImmediate(resolve));

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(1);
        expect(mockLstat).toHaveBeenCalledWith(filePath);
        expect(mockOpenPath).toHaveBeenCalledTimes(1);
        expect(mockOpenPath).toHaveBeenCalledWith(filePath);
        expect(mockShowItemInFolder).not.toHaveBeenCalled();
        expect(responseSettled).toBe(false);

        resolveOpenPath('');
        await expect(response).resolves.toEqual({ success: true });
    });

    it('returns the native shell error when playback fails but the file remains available', async () => {
        const filePath = '/downloads/play-shell-error.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat.mockReturnValue({
            isFile: () => true,
            isSymbolicLink: () => false,
        });
        mockOpenPath.mockResolvedValue('No application can open this file');

        await expect(
            getHandler('DOWNLOADS_PLAY_FILE')(null, filePath)
        ).resolves.toEqual({
            error: 'No application can open this file',
            success: false,
        });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(2);
    });

    it('reports a file-disappeared race when the native shell cannot open the path', async () => {
        const filePath = '/downloads/play-disappeared.mp4';
        const lookup = mockManagedPath(MANAGED_PATH_STATE.MANAGED);
        mockLstat
            .mockReturnValueOnce({
                isFile: () => true,
                isSymbolicLink: () => false,
            })
            .mockImplementationOnce(() => {
                throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            });
        mockOpenPath.mockResolvedValue('The file does not exist');

        await expect(
            getHandler('DOWNLOADS_PLAY_FILE')(null, filePath)
        ).resolves.toEqual({
            error: 'File not found',
            success: false,
        });

        expectManagedPathLookup(lookup, filePath);
        expect(mockLstat).toHaveBeenCalledTimes(2);
    });
});
