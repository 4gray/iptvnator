import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { FavoriteChannelsM3uExportService } from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { createExportFavoritesAction } from './unified-collection-export-action';

const channel: UnifiedCollectionItem = {
    uid: 'm3u::playlist-1::one',
    name: 'Channel One',
    contentType: 'live',
    sourceType: 'm3u',
    playlistId: 'playlist-1',
    playlistName: 'Playlist One',
    streamUrl: 'https://stream.example.test/one.m3u8',
};

describe('createExportFavoritesAction', () => {
    const build = jest.fn();
    const notifications = {
        success: jest.fn(),
        info: jest.fn(),
        error: jest.fn(),
    };
    const saveFileDialog = jest.fn();
    const writeFile = jest.fn();

    function createAction(desktop: boolean, folder?: string) {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: FavoriteChannelsM3uExportService,
                    useValue: { build },
                },
                { provide: NotificationService, useValue: notifications },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDesktopFileSave: desktop },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key.split('.').pop(),
                    },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            createExportFavoritesAction({
                items: () => [channel],
                groupOf: () => folder,
                fileName: () => folder,
            })
        );
    }

    beforeEach(() => {
        jest.clearAllMocks();
        TestBed.resetTestingModule();
        (window as { electron?: unknown }).electron = {
            saveFileDialog,
            writeFile,
        };
        build.mockResolvedValue({ text: '#EXTM3U\n', exported: 1, skipped: 0 });
    });

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('saves through the desktop dialog, named after the folder', async () => {
        saveFileDialog.mockResolvedValue('/tmp/Sports: live.m3u');

        await createAction(true, 'Sports: live').run();

        expect(build).toHaveBeenCalledWith([channel], expect.any(Function));
        expect(saveFileDialog).toHaveBeenCalledWith('Sports live.m3u', [
            { name: 'EXPORT_FILE_TYPE', extensions: ['m3u', 'm3u8'] },
        ]);
        expect(writeFile).toHaveBeenCalledWith(
            '/tmp/Sports: live.m3u',
            '#EXTM3U\n'
        );
        expect(notifications.success).toHaveBeenCalledWith(
            'WORKSPACE.GLOBAL_FAVORITES.EXPORT_DONE',
            { count: 1 }
        );
    });

    it('does nothing more when the save dialog is canceled', async () => {
        saveFileDialog.mockResolvedValue(undefined);

        await createAction(true).run();

        expect(writeFile).not.toHaveBeenCalled();
        expect(notifications.success).not.toHaveBeenCalled();
    });

    it('downloads in the browser and says how many were left out', async () => {
        build.mockResolvedValue({ text: '#EXTM3U\n', exported: 1, skipped: 2 });
        const click = jest
            .spyOn(HTMLAnchorElement.prototype, 'click')
            .mockImplementation(function (this: HTMLAnchorElement) {
                expect(this.download).toBe('EXPORT_FILE_NAME.m3u');
            });
        URL.createObjectURL = jest.fn(() => 'blob:test');
        URL.revokeObjectURL = jest.fn();

        await createAction(false).run();

        expect(click).toHaveBeenCalledTimes(1);
        expect(saveFileDialog).not.toHaveBeenCalled();
        expect(notifications.info).toHaveBeenCalledWith(
            'WORKSPACE.GLOBAL_FAVORITES.EXPORT_DONE_SKIPPED',
            { count: 1, skipped: 2 }
        );
        click.mockRestore();
    });

    it('tells the user when no channel could be written', async () => {
        build.mockResolvedValue({ text: '#EXTM3U\n', exported: 0, skipped: 3 });

        await createAction(true).run();

        expect(saveFileDialog).not.toHaveBeenCalled();
        expect(notifications.error).toHaveBeenCalledWith(
            'WORKSPACE.GLOBAL_FAVORITES.EXPORT_NOTHING'
        );
    });

    it('reports a failed export', async () => {
        build.mockRejectedValue(new Error('synthetic failure'));

        await createAction(true).run();

        expect(notifications.error).toHaveBeenCalledWith(
            'WORKSPACE.GLOBAL_FAVORITES.EXPORT_FAILED'
        );
    });
});
