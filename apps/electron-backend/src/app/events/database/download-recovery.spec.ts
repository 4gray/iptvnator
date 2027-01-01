type StatSyncStub = (path: string) => { isFile: () => boolean; size: number };
let statSyncOverride: StatSyncStub | null = null;
jest.mock('node:fs', () => ({
    ...jest.requireActual('node:fs'),
    statSync: (path: string) =>
        statSyncOverride
            ? statSyncOverride(path)
            : jest.requireActual('node:fs').statSync(path),
}));

describe('resetStaleDownloads', () => {
    it('keeps interrupted partial downloads as paused and pauses queued rows', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
            {
                filePath: null,
                id: 2,
                status: 'queued',
                totalBytes: null,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 64),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 64,
                status: 'paused',
            })
        );
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 0,
                status: 'paused',
            })
        );
        expect(set).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
        expect(removePartialDownloadFile).not.toHaveBeenCalled();
    });

    it('leaves downloads this process already runs or queued untouched', async () => {
        jest.resetModules();

        const rows = [
            {
                filePath: '/downloads/live.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
            {
                filePath: null,
                id: 2,
                status: 'queued',
                totalBytes: null,
            },
            {
                filePath: '/downloads/stale.mp4',
                id: 3,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(rows),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const getPartialDownloadSize = jest.fn(() => 64);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize,
            removePartialDownloadFile: jest.fn(),
        }));
        jest.doMock('./download-runtime', () => ({
            hasRuntimeDownload: (id: number) => id === 1 || id === 2,
        }));

        try {
            const { resetStaleDownloads } = await import('./download-recovery');
            await resetStaleDownloads();
        } finally {
            // resetModules() keeps doMock registrations for later tests.
            jest.dontMock('./download-runtime');
        }

        expect(set).toHaveBeenCalledTimes(1);
        expect(getPartialDownloadSize).toHaveBeenCalledTimes(1);
        expect(getPartialDownloadSize).toHaveBeenCalledWith(
            '/downloads/stale.mp4'
        );
    });

    it('commits a finalized download whose completion was interrupted', async () => {
        jest.resetModules();

        // Crash happened after finalizePartialDownload() (final file on disk,
        // .part gone) but before persistCompletion() flipped the row.
        const staleDownloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 9,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        statSyncOverride = () => ({ isFile: () => true, size: 100 });
        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        try {
            const recovery = await import('./download-recovery');
            await recovery.resetStaleDownloads();
        } finally {
            statSyncOverride = null;
        }

        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 100,
                errorMessage: null,
                status: 'completed',
            })
        );
        // Any leftover .part from the interrupted commit is cleaned up, and
        // the final file's path is never cleared or deleted.
        expect(removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/movie.mp4'
        );
        expect(set).not.toHaveBeenCalledWith(
            expect.objectContaining({ status: 'failed' })
        );
    });

    it('keeps the retained partial of a resumed download that was still queued', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/resumed.mp4',
                id: 7,
                status: 'queued',
                totalBytes: 1000,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 900),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(removePartialDownloadFile).not.toHaveBeenCalled();
        expect(set).toHaveBeenCalledTimes(1);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                bytesDownloaded: 900,
                errorMessage: null,
                status: 'paused',
                totalBytes: 1000,
            })
        );
    });

    it('removes non-recoverable interrupted partial files before clearing the persisted path', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/empty.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/empty.mp4'
        );
        expect(
            removePartialDownloadFile.mock.invocationCallOrder[0]
        ).toBeLessThan(set.mock.invocationCallOrder[0]);
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                errorMessage: 'Download interrupted by application restart',
                filePath: null,
                status: 'failed',
            })
        );
    });

    it('keeps the persisted path when non-recoverable partial cleanup fails', async () => {
        jest.resetModules();

        const staleDownloads = [
            {
                filePath: '/downloads/locked.mp4',
                id: 1,
                status: 'downloading',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(staleDownloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const deleteError = new Error('permission denied');
        const removePartialDownloadFile = jest.fn(() => {
            throw deleteError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(() => 0),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        try {
            await resetStaleDownloads();

            expect(removePartialDownloadFile).toHaveBeenCalledWith(
                '/downloads/locked.mp4'
            );
            const failedUpdate = (set.mock.calls as unknown[][]).find(
                ([value]) =>
                    (value as { status?: string } | undefined)?.status ===
                    'failed'
            )?.[0] as Record<string, unknown> | undefined;
            expect(failedUpdate).toEqual(
                expect.objectContaining({
                    errorMessage: 'Download interrupted by application restart',
                    status: 'failed',
                })
            );
            expect(failedUpdate).not.toHaveProperty('filePath');
            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads]',
                'Failed to delete interrupted partial file:',
                '/downloads/locked.mp4',
                expect.objectContaining({ message: deleteError.message })
            );
        } finally {
            consoleError.mockRestore();
        }
    });

    it('removes leftover partial files for completed downloads without changing their status', async () => {
        jest.resetModules();

        const downloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 1,
                status: 'completed',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(downloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const removePartialDownloadFile = jest.fn();

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        await resetStaleDownloads();

        expect(removePartialDownloadFile).toHaveBeenCalledWith(
            '/downloads/movie.mp4'
        );
        expect(set).not.toHaveBeenCalled();
    });

    it('keeps completed downloads completed when leftover partial cleanup still fails', async () => {
        jest.resetModules();

        const downloads = [
            {
                filePath: '/downloads/movie.mp4',
                id: 1,
                status: 'completed',
                totalBytes: 100,
            },
        ];
        const set = jest.fn(() => ({
            where: jest.fn().mockResolvedValue(undefined),
        }));
        const db = {
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn().mockResolvedValue(downloads),
                })),
            })),
            update: jest.fn(() => ({ set })),
        };
        const cleanupError = new Error('locked');
        const removePartialDownloadFile = jest.fn(() => {
            throw cleanupError;
        });
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        jest.doMock('../../database/connection', () => ({
            getDatabase: jest.fn().mockResolvedValue(db),
        }));
        jest.doMock('./download-file-path', () => ({
            getPartialDownloadSize: jest.fn(),
            removePartialDownloadFile,
        }));

        const { resetStaleDownloads } = await import('./download-recovery');

        try {
            await resetStaleDownloads();

            expect(removePartialDownloadFile).toHaveBeenCalledWith(
                '/downloads/movie.mp4'
            );
            expect(set).not.toHaveBeenCalled();
            expect(consoleError).toHaveBeenCalledWith(
                '[Downloads]',
                'Failed to delete completed partial file:',
                '/downloads/movie.mp4',
                expect.objectContaining({ message: cleanupError.message })
            );
        } finally {
            consoleError.mockRestore();
        }
    });
});
