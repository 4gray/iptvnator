import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamRefreshFlowService } from '@iptvnator/playlist/shared/ui';
import {
    ChannelFramesService,
    PlaybackPositionRuntimeBridgeService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { DownloadsService } from '@iptvnator/services/downloads';
import { RecordingsService } from '@iptvnator/services/recordings';
import { TmdbCacheService } from '@iptvnator/shared/tmdb-runtime';
import { NotificationService } from '@iptvnator/services/notifications';
import type {
    CompactDatabaseResult,
    StoragePart,
    StorageUsage,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    SettingsStorageFacade,
    STORAGE_AUTO_COMPACT_MIN_BYTES,
} from './settings-storage.facade';
import type { StorageRow } from './settings-storage.utils';

const MB = 1024 * 1024;

function usageOf(bytes: Partial<Record<StoragePart['kind'], number>>) {
    return {
        measuredAt: 1,
        databaseBytes: 0,
        dataDirectory: '/synthetic/data',
        freeDiskBytes: 10 * MB,
        parts: Object.entries(bytes).map(([kind, value]) => ({
            kind: kind as StoragePart['kind'],
            bytes: value,
            estimated: false,
            items:
                kind === 'xtream'
                    ? [
                          {
                              id: 'synthetic-a',
                              label: 'Synthetic A',
                              bytes: value,
                          },
                      ]
                    : [],
        })),
    } satisfies StorageUsage;
}

describe('SettingsStorageFacade', () => {
    let facade: SettingsStorageFacade;
    const originalElectron = window.electron;
    let bridge: {
        storageGetUsage: Mock;
        storageCompactDatabase: Mock;
        storageClearImageCache: Mock;
        storageRevealDataDirectory: Mock;
        downloadsDeleteWithFile: (id: number) => unknown;
    };
    let notifications: { success: Mock; error: Mock };
    let dialog: { openConfirmDialog: Mock };
    let epg: { clearEpgData: Mock; clearEpgDataForSource: Mock };
    let tmdb: { clear: Mock };
    let refreshFlow: { clearCatalog: Mock };
    let router: { navigate: Mock };
    let confirmed: Promise<void> | undefined;
    let positions: { getAllPlaybackPositions: Mock };
    let deleteDownloadWithFile: Mock;
    let supported: boolean;
    let frames: {
        usage: ReturnType<typeof signal<{ count: number; bytes: number }>>;
        load: Mock;
        clear: Mock;
    };

    const row = (kind: StorageRow['kind']) => {
        const found = facade.view()?.rows.find((item) => item.kind === kind);
        if (!found) throw new Error(`missing row ${kind}`);
        return found;
    };
    const compacted: CompactDatabaseResult = {
        status: 'compacted',
        beforeBytes: 0,
        afterBytes: 0,
    };
    /** Lets the fire-and-forget action behind a click settle. */
    const settle = async () => {
        await confirmed;
        for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    };

    beforeEach(() => {
        supported = true;
        confirmed = undefined;
        frames = {
            usage: signal({ count: 0, bytes: 0 }),
            load: vi.fn().mockResolvedValue(undefined),
            clear: vi.fn(),
        };
        bridge = {
            storageGetUsage: vi.fn(),
            storageCompactDatabase: vi.fn().mockResolvedValue(compacted),
            storageClearImageCache: vi
                .fn()
                .mockResolvedValue({ success: true }),
            storageRevealDataDirectory: vi.fn(),
            downloadsDeleteWithFile: (id: number) => deleteDownloadWithFile(id),
        };
        window.electron = bridge as unknown as typeof window.electron;
        notifications = { success: vi.fn(), error: vi.fn() };
        dialog = {
            openConfirmDialog: vi.fn(
                ({ onConfirm }: { onConfirm: () => void }) => onConfirm()
            ),
        };
        epg = {
            clearEpgData: vi.fn().mockResolvedValue({ success: true }),
            clearEpgDataForSource: vi.fn().mockResolvedValue({ success: true }),
        };
        tmdb = { clear: vi.fn().mockResolvedValue(3) };
        refreshFlow = { clearCatalog: vi.fn().mockResolvedValue(true) };
        router = { navigate: vi.fn() };
        positions = {
            getAllPlaybackPositions: vi.fn().mockResolvedValue([
                {
                    contentXtreamId: 77,
                    contentType: 'vod',
                    positionSeconds: 5300,
                    durationSeconds: 5400,
                },
            ]),
        };
        deleteDownloadWithFile = vi.fn().mockResolvedValue({ success: true });

        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SettingsStorageFacade,
                provideMockStore({
                    selectors: [
                        {
                            selector: selectAllPlaylistsMeta,
                            value: [
                                { _id: 'synthetic-a', title: 'Synthetic A' },
                            ],
                        },
                    ],
                }),
                { provide: NotificationService, useValue: notifications },
                { provide: ChannelFramesService, useValue: frames },
                { provide: DialogService, useValue: dialog },
                { provide: EpgRuntimeBridgeService, useValue: epg },
                { provide: TmdbCacheService, useValue: tmdb },
                { provide: XtreamRefreshFlowService, useValue: refreshFlow },
                { provide: Router, useValue: router },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsStorageUsage() {
                            return supported;
                        },
                        supportsDeletingDownloadFiles: true,
                    },
                },
                {
                    provide: SourceActivityService,
                    useValue: { isBusy: (id: string) => id === 'busy-source' },
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        downloads: signal([
                            {
                                id: 1,
                                playlistId: 'synthetic-a',
                                xtreamId: 77,
                                contentType: 'vod',
                                title: 'Synthetic Movie',
                                status: 'completed',
                                filePath: '/synthetic/movie.mp4',
                                totalBytes: 5 * MB,
                            },
                        ]),
                        loadDownloads: vi.fn().mockResolvedValue(undefined),
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: positions,
                },
                {
                    provide: RecordingsService,
                    useValue: {
                        recordings: signal([]),
                        loadRecordings: vi.fn().mockResolvedValue(undefined),
                    },
                },
            ],
        });
        facade = TestBed.inject(SettingsStorageFacade);
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('measures on demand and adds the download manager files', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 20 * MB }));

        await facade.load();

        expect(facade.state()).toBe('ready');
        expect(facade.view()?.totalBytes).toBe(25 * MB);
        expect(row('downloads').bytes).toBe(5 * MB);
        expect(facade.dataDirectory()).toBe('/synthetic/data');
        expect(facade.freeDiskBytes()).toBe(10 * MB);
    });

    it('reports an error state when the bridge fails or is missing', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        bridge.storageGetUsage.mockRejectedValue(new Error('synthetic'));
        await facade.load();
        expect(facade.state()).toBe('error');

        supported = false;
        await facade.load();
        expect(facade.state()).toBe('error');
        expect(bridge.storageGetUsage).toHaveBeenCalledTimes(1);
    });

    it('compacts after a clean-up that left enough free pages and reports what the disk got back', async () => {
        bridge.storageGetUsage
            .mockResolvedValueOnce(usageOf({ epg: 100 * MB }))
            .mockResolvedValueOnce(
                usageOf({ 'db-free': STORAGE_AUTO_COMPACT_MIN_BYTES })
            )
            .mockResolvedValueOnce(usageOf({ 'db-free': 0 }));
        await facade.load();

        facade.runAction(row('epg'));
        await settle();

        expect(dialog.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({ tone: 'destructive' })
        );
        expect(epg.clearEpgData).toHaveBeenCalledTimes(1);
        expect(bridge.storageCompactDatabase).toHaveBeenCalledTimes(1);
        expect(notifications.success).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.FREED',
            { size: '100 MB' }
        );
        expect(facade.busy()).toBeNull();
    });

    it('reports a failure when the automatic compaction itself breaks', async () => {
        bridge.storageGetUsage
            .mockResolvedValueOnce(usageOf({ epg: 100 * MB }))
            .mockResolvedValue(
                usageOf({ 'db-free': STORAGE_AUTO_COMPACT_MIN_BYTES })
            );
        bridge.storageCompactDatabase.mockRejectedValue(new Error('disk'));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await facade.load();

        facade.runAction(row('epg'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(notifications.success).not.toHaveBeenCalled();
        expect(facade.busy()).toBeNull();
    });

    it('skips the rewrite when a clean-up freed only a little', async () => {
        bridge.storageGetUsage
            .mockResolvedValueOnce(usageOf({ tmdb: 2 * MB }))
            .mockResolvedValueOnce(usageOf({ 'db-free': 2 * MB }));
        await facade.load();

        facade.runAction(row('tmdb'));
        await settle();

        expect(tmdb.clear).toHaveBeenCalledTimes(1);
        expect(bridge.storageCompactDatabase).not.toHaveBeenCalled();
        expect(notifications.success).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.NOTHING_FREED'
        );
    });

    it('says why the space did not come back when compaction could not run', async () => {
        bridge.storageGetUsage.mockResolvedValue(
            usageOf({ 'db-free': 500 * MB })
        );
        bridge.storageCompactDatabase.mockResolvedValue({
            status: 'no-space',
            beforeBytes: 1,
            afterBytes: 1,
        });
        await facade.load();

        facade.runAction(row('db-free'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.COMPACT_NO_SPACE'
        );
        expect(notifications.success).not.toHaveBeenCalled();
    });

    it('asks to retry when the database is busy and reports a broken compaction', async () => {
        bridge.storageGetUsage.mockResolvedValue(
            usageOf({ 'db-free': 500 * MB })
        );
        bridge.storageCompactDatabase.mockResolvedValueOnce({
            status: 'busy',
            beforeBytes: 1,
            afterBytes: 1,
        });
        await facade.load();

        facade.runAction(row('db-free'));
        await settle();
        expect(notifications.error).toHaveBeenLastCalledWith(
            'SETTINGS.STORAGE.COMPACT_BUSY'
        );

        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        bridge.storageCompactDatabase.mockRejectedValueOnce(new Error('disk'));
        facade.runAction(row('db-free'));
        await settle();
        expect(notifications.error).toHaveBeenLastCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(notifications.success).not.toHaveBeenCalled();
        expect(facade.busy()).toBeNull();
    });

    it('reports an image cache that could not be cleared', async () => {
        bridge.storageGetUsage.mockResolvedValue(
            usageOf({ 'image-cache': 30 * MB })
        );
        bridge.storageClearImageCache.mockResolvedValue({ success: false });
        await facade.load();

        facade.runAction(row('image-cache'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(facade.busy()).toBeNull();
    });

    it('reports a clean-up that throws', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 9 * MB }));
        epg.clearEpgData.mockRejectedValue(new Error('worker'));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await facade.load();

        facade.runAction(row('epg'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(facade.busy()).toBeNull();
    });

    it('opens the data folder and leaves unknown or item-less parts alone', async () => {
        bridge.storageGetUsage.mockResolvedValue(
            usageOf({ xtream: 80 * MB, tmdb: 5 * MB, personal: MB })
        );
        await facade.load();

        await facade.revealDataDirectory();
        expect(bridge.storageRevealDataDirectory).toHaveBeenCalledTimes(1);
        expect(facade.dataDirectory()).toBe('/synthetic/data');
        expect(facade.freeDiskBytes()).toBe(10 * MB);

        expect(facade.canClearItem(row('tmdb'))).toBe(false);
        // A catalog whose playlist is gone has nothing to refresh through.
        facade.clearItem(row('xtream'), {
            id: 'synthetic-missing',
            label: 'Synthetic Missing',
            bytes: 1,
        });
        facade.clearItem(row('tmdb'), { id: 'x', label: 'x', bytes: 1 });
        facade.runAction(row('personal'));
        await settle();

        expect(dialog.openConfirmDialog).not.toHaveBeenCalled();
        expect(
            facade.isItemLocked(row('tmdb'), {
                id: 'busy-source',
                label: 'x',
                bytes: 1,
            })
        ).toBe(false);
    });

    it('reports a failed clean-up and never claims freed space', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ tmdb: 50 * MB }));
        tmdb.clear.mockResolvedValue(null);
        await facade.load();

        facade.runAction(row('tmdb'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(notifications.success).not.toHaveBeenCalled();
        expect(facade.busy()).toBeNull();
    });

    it('clears one guide source by its full URL', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 9 * MB }));
        await facade.load();
        const item = {
            id: 'https://epg.example.test/a.xml?token=synthetic',
            label: 'epg.example.test/a.xml',
            bytes: 9 * MB,
        };

        facade.clearItem(row('epg'), item);
        await settle();

        expect(dialog.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({ subtitle: 'epg.example.test/a.xml' })
        );
        expect(epg.clearEpgDataForSource).toHaveBeenCalledWith(item.id);
    });

    it('clears an Xtream catalog through the shared refresh flow', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ xtream: 80 * MB }));
        await facade.load();
        const xtream = row('xtream');

        expect(facade.canClearItem(xtream)).toBe(true);
        facade.clearItem(xtream, xtream.items[0]);
        await settle();

        expect(refreshFlow.clearCatalog).toHaveBeenCalledWith(
            expect.objectContaining({ _id: 'synthetic-a' }),
            expect.objectContaining({ isBusy: expect.any(Function) })
        );
        expect(
            facade.isItemLocked(xtream, {
                ...xtream.items[0],
                id: 'busy-source',
            })
        ).toBe(true);
    });

    it('clears the image cache without touching the database', async () => {
        bridge.storageGetUsage
            .mockResolvedValueOnce(usageOf({ 'image-cache': 30 * MB }))
            .mockResolvedValueOnce(usageOf({ 'image-cache': 0 }));
        await facade.load();

        facade.runAction(row('image-cache'));
        await settle();

        expect(bridge.storageClearImageCache).toHaveBeenCalledTimes(1);
        expect(bridge.storageCompactDatabase).not.toHaveBeenCalled();
        expect(notifications.success).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.FREED',
            { size: '30 MB' }
        );
    });

    it('clears channel frames and reports the space they took', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({}));
        frames.usage.set({ count: 3, bytes: 12 * MB });
        frames.clear.mockImplementation(async () =>
            frames.usage.set({ count: 0, bytes: 0 })
        );
        await facade.load();

        facade.runAction(row('channel-frames'));
        await settle();

        expect(frames.clear).toHaveBeenCalledTimes(1);
        expect(bridge.storageCompactDatabase).not.toHaveBeenCalled();
        expect(notifications.success).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.FREED',
            { size: '12 MB' }
        );
        expect(facade.busy()).toBeNull();
    });

    it('reports channel frames that could not be cleared', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({}));
        frames.usage.set({ count: 3, bytes: 12 * MB });
        frames.clear.mockRejectedValue(new Error('blocked'));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await facade.load();

        facade.runAction(row('channel-frames'));
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
        expect(facade.busy()).toBeNull();
    });

    it('sends downloads to their own manager', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({}));
        await facade.load();

        facade.runAction(row('downloads'));

        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'downloads',
        ]);
    });

    it('finds downloads watched to the end and deletes them with their files', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 20 * MB }));
        await facade.load();

        expect(positions.getAllPlaybackPositions).toHaveBeenCalledWith(
            'synthetic-a'
        );
        expect(facade.watched()).toEqual({ ids: [1], bytes: 5 * MB });

        facade.runReclaim({
            kind: 'downloads',
            labelKey: 'SETTINGS.STORAGE.WATCHED_DOWNLOADS',
            bytes: 5 * MB,
            count: 1,
            row: null,
        });
        await settle();

        expect(dialog.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({ tone: 'destructive' })
        );
        expect(deleteDownloadWithFile).toHaveBeenCalledWith(1);
        expect(facade.busy()).toBeNull();
    });

    it('reports a file that could not be deleted', async () => {
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 20 * MB }));
        await facade.load();
        deleteDownloadWithFile.mockResolvedValue({
            success: false,
            error: 'synthetic',
        });

        facade.runReclaim({
            kind: 'downloads',
            labelKey: 'SETTINGS.STORAGE.WATCHED_DOWNLOADS',
            bytes: 5 * MB,
            count: 1,
            row: null,
        });
        await settle();

        expect(notifications.error).toHaveBeenCalledWith(
            'SETTINGS.STORAGE.CLEAR_FAILED'
        );
    });

    it('runs the part action behind a part shortcut', async () => {
        bridge.storageGetUsage.mockResolvedValue(
            usageOf({ 'image-cache': 40 * MB })
        );
        await facade.load();

        facade.runReclaim({
            kind: 'image-cache',
            labelKey: 'x',
            bytes: 40 * MB,
            row: row('image-cache'),
        });
        await settle();

        expect(bridge.storageClearImageCache).toHaveBeenCalled();
    });

    it('treats unreadable watch progress as nothing watched', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        positions.getAllPlaybackPositions.mockRejectedValue(
            new Error('synthetic')
        );
        bridge.storageGetUsage.mockResolvedValue(usageOf({ epg: 20 * MB }));
        await facade.load();

        expect(facade.watched()).toEqual({ ids: [], bytes: 0 });
    });
});
