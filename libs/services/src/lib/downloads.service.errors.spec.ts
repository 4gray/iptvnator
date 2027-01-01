import { signal } from '@angular/core';
import { DownloadListLoadState } from './download-list-load-state';
import { DownloadsService } from './downloads.service';

type AnyMethod = (...args: unknown[]) => Promise<unknown>;

const testWindow = window as unknown as { electron?: unknown };

/** Every bridge call rejects, except the folder lookup when one is given. */
function failingBridge(folder: string | null): Record<string, jest.Mock> {
    const calls: Record<string, jest.Mock> = {};
    return new Proxy(calls, {
        get(target, property: string) {
            if (property === 'downloadsGetDefaultFolder' && folder) {
                target[property] ??= jest.fn(async () => folder);
            }
            target[property] ??= jest
                .fn()
                .mockRejectedValue(new Error(`synthetic ${property} failure`));
            return target[property];
        },
    });
}

function createService(): DownloadsService {
    const downloadListLoadState = new DownloadListLoadState();
    const service = Object.create(DownloadsService.prototype);
    Object.assign(service, {
        downloads: signal([]),
        downloadFolder: signal(''),
        isAvailable: () => true,
        downloadListLoadState,
        isLoadingDownloads: downloadListLoadState.isLoading,
        hasAuthoritativeDownloadList:
            downloadListLoadState.hasAuthoritativeList,
        hasLoadedDownloads: downloadListLoadState.hasLoaded,
    });
    return service as DownloadsService;
}

const CASES: ReadonlyArray<readonly [string, unknown[]]> = [
    ['loadDownloads', []],
    ['startDownload', [{ url: 'https://example.test/v.mp4', title: 'V' }]],
    ['cancelDownload', [1]],
    ['pauseDownload', [1]],
    ['resumeDownload', [1]],
    ['retryDownload', [1]],
    ['redownloadMissing', [1]],
    ['removeDownload', [1]],
    ['playDownload', ['/synthetic/video.mp4']],
    ['revealFile', ['/synthetic/video.mp4']],
    ['selectFolder', []],
    ['clearCompleted', []],
];

describe('DownloadsService bridge failures', () => {
    const originalElectron = testWindow.electron;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        errorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        testWindow.electron = originalElectron;
    });

    it.each(CASES)(
        '%s logs the failure under the DownloadsService scope',
        async (name, args) => {
            testWindow.electron = failingBridge('/synthetic/downloads');
            const service = createService();
            const method = (service as unknown as Record<string, AnyMethod>)[
                name
            ];

            await method.apply(service, args);

            expect(errorSpy).toHaveBeenCalled();
            expect(errorSpy.mock.calls[0][0]).toBe('[DownloadsService]');
        }
    );

    it('logs a failed folder lookup and reports no folder', async () => {
        testWindow.electron = failingBridge(null);
        const service = createService();

        await expect(service.loadDownloadFolder()).resolves.toBe('');
        expect(errorSpy.mock.calls[0]).toEqual(
            expect.arrayContaining([
                '[DownloadsService]',
                'Error getting default folder:',
            ])
        );
    });
});
