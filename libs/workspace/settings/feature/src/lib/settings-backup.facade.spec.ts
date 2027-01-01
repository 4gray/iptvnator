import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import {
    selectAllPlaylistsMeta,
    selectIsEpgAvailable,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { PlaylistBackupService } from '@iptvnator/services/playlist-backup';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { MockProvider } from 'ng-mocks';
import { SettingsBackupFacade } from './settings-backup.facade';
import { SettingsSnackbarService } from './settings-snackbar.service';
import {
    BACKUP_EXPORT_RESULT,
    createElectronStub,
    LazySnackBarStub,
} from './test-stubs/settings-test-harness.stub';

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});

describe('SettingsBackupFacade', () => {
    let facade: SettingsBackupFacade;
    let playlistBackupService: PlaylistBackupService;
    const originalElectron = window.electron;

    /** The component normally supplies a paint frame; tests skip the wait */
    const noWait = () => Promise.resolve();

    function configure(): void {
        TestBed.configureTestingModule({
            providers: [
                SettingsBackupFacade,
                SettingsSnackbarService,
                { provide: LazySnackBar, useClass: LazySnackBarStub },
                MockProvider(PlaylistBackupService, {
                    exportBackup: vi
                        .fn()
                        .mockResolvedValue(BACKUP_EXPORT_RESULT),
                    importBackup: vi.fn(),
                }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: vi.fn(),
                }),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [] },
                        { selector: selectIsEpgAvailable, value: false },
                        { selector: selectPlaylistsLoadingFlag, value: true },
                    ],
                }),
            ],
            imports: [TranslateModule.forRoot()],
        });

        facade = TestBed.inject(SettingsBackupFacade);
        playlistBackupService = TestBed.inject(PlaylistBackupService);
    }

    beforeEach(() => {
        window.electron = createElectronStub();
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('does not generate a backup or report success for unsupported TV export', async () => {
        document.documentElement.classList.add('tv-shell');
        try {
            configure();
            expect(facade.supportsExport).toBe(false);
            const notice = vi.spyOn(
                TestBed.inject(SettingsSnackbarService),
                'success'
            );
            await facade.exportData(noWait);
            expect(playlistBackupService.exportBackup).not.toHaveBeenCalled();
            expect(window.electron.saveFileDialog).not.toHaveBeenCalled();
            expect(notice).not.toHaveBeenCalled();
            expect(facade.isExportingData()).toBe(false);
        } finally {
            document.documentElement.classList.remove('tv-shell');
        }
    });

    it('keeps Android Touch backups import-only before TV styling is applied', async () => {
        Reflect.set(window, 'TvShell', { postMessage: vi.fn() });
        try {
            configure();
            expect(facade.supportsExport).toBe(false);
            await facade.exportData(noWait);
            expect(playlistBackupService.exportBackup).not.toHaveBeenCalled();
        } finally {
            Reflect.deleteProperty(window, 'TvShell');
        }
    });

    it('shows an export busy state until the backup file has been written', async () => {
        configure();
        let resolveExport: (value: typeof BACKUP_EXPORT_RESULT) => void = () =>
            undefined;
        (playlistBackupService.exportBackup as Mock).mockReturnValueOnce(
            new Promise((resolve) => {
                resolveExport = resolve;
            })
        );

        const exportPromise = facade.exportData(noWait);

        expect(facade.isExportingData()).toBe(true);

        resolveExport(BACKUP_EXPORT_RESULT);
        await exportPromise;

        expect(window.electron.saveFileDialog).toHaveBeenCalledWith(
            BACKUP_EXPORT_RESULT.defaultFileName,
            [
                {
                    extensions: ['json'],
                    name: 'JSON',
                },
            ]
        );
        expect(window.electron.writeFile).toHaveBeenCalledWith(
            '/tmp/backup.json',
            '{}'
        );
        expect(facade.isExportingData()).toBe(false);
    });

    it('blocks import while the save dialog is open and treats cancellation as a no-op', async () => {
        configure();
        let cancelSave!: (path: string | null) => void;
        vi.spyOn(window.electron, 'saveFileDialog').mockImplementation(
            () =>
                new Promise((resolve) => {
                    cancelSave = resolve;
                })
        );
        const create = vi.spyOn(document, 'createElement');
        const running = facade.exportData(noWait);
        // Wait for the asynchronous backup read to reach the native dialog.
        while (!cancelSave) await Promise.resolve();
        facade.importData(vi.fn());
        expect(create).not.toHaveBeenCalled();
        cancelSave(null);
        await running;
        expect(facade.isBusy()).toBe(false);
        expect(window.electron.writeFile).not.toHaveBeenCalled();
        expect(
            (TestBed.inject(LazySnackBar) as unknown as LazySnackBarStub).open
        ).not.toHaveBeenCalled();
        create.mockRestore();
    });

    it('falls back to browser backup download when desktop file-save preload is incomplete', async () => {
        const saveFileDialog = vi.fn().mockResolvedValue('/tmp/backup.json');
        window.electron = {
            platform: 'linux',
            saveFileDialog,
        } as unknown as typeof window.electron;
        configure();

        const createObjectURL = vi.fn().mockReturnValue('blob:backup');
        const revokeObjectURL = vi.fn();
        const originalCreateObjectURL = window.URL.createObjectURL;
        const originalRevokeObjectURL = window.URL.revokeObjectURL;
        Object.defineProperty(window.URL, 'createObjectURL', {
            configurable: true,
            value: createObjectURL,
        });
        Object.defineProperty(window.URL, 'revokeObjectURL', {
            configurable: true,
            value: revokeObjectURL,
        });
        const clickSpy = vi
            .spyOn(HTMLAnchorElement.prototype, 'click')
            .mockImplementation(() => undefined);

        try {
            await facade.exportData(noWait);

            expect(saveFileDialog).not.toHaveBeenCalled();
            expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
            expect(clickSpy).toHaveBeenCalled();
            expect(revokeObjectURL).toHaveBeenCalledWith('blob:backup');
        } finally {
            clickSpy.mockRestore();
            Object.defineProperty(window.URL, 'createObjectURL', {
                configurable: true,
                value: originalCreateObjectURL,
            });
            Object.defineProperty(window.URL, 'revokeObjectURL', {
                configurable: true,
                value: originalRevokeObjectURL,
            });
        }
    });

    it('reports a failed export and clears the busy state', async () => {
        configure();
        (playlistBackupService.exportBackup as Mock).mockRejectedValueOnce(
            new Error('disk full')
        );
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const snackBar = TestBed.inject(
            LazySnackBar
        ) as unknown as LazySnackBarStub;

        await facade.exportData(noWait);

        expect(facade.isExportingData()).toBe(false);
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.BACKUP_EXPORT_FAILED',
            'CLOSE',
            ERROR_TOAST
        );
    });

    it('reconciles a pending Xtream restore before completing an import', async () => {
        configure();
        const input = document.createElement('input');
        const file = {
            text: vi.fn().mockResolvedValue('{}'),
        } as unknown as File;
        Object.defineProperty(input, 'files', { value: [file] });
        const addEventListener = vi.spyOn(input, 'addEventListener');
        const createElement = vi
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        vi.spyOn(input, 'click').mockImplementation(() => undefined);
        const summary = {
            imported: 0,
            merged: 0,
            skipped: 0,
            failed: 1,
            errors: ['pending restore state could not be consumed'],
        };
        (playlistBackupService.importBackup as Mock).mockResolvedValue(summary);
        const onImported = vi.fn();
        const xtreamStore = TestBed.inject(XtreamStore);

        facade.importData(onImported);
        const changeListener = addEventListener.mock.calls.find(
            ([type]) => type === 'change'
        )?.[1] as (event: Event) => Promise<void>;
        await changeListener({ target: input } as unknown as Event);

        expect(facade.importSummary()).toEqual(summary);
        expect(xtreamStore.reconcilePendingRestoreBlock).toHaveBeenCalledTimes(
            1
        );
        expect(onImported).toHaveBeenCalledTimes(1);
        expect(
            (xtreamStore.reconcilePendingRestoreBlock as Mock).mock
                .invocationCallOrder[0]
        ).toBeLessThan(onImported.mock.invocationCallOrder[0]);
        createElement.mockRestore();
    });
    it('keeps import busy through file reading and blocks another import or export', async () => {
        configure();
        const input = document.createElement('input');
        let finishRead!: (text: string) => void;
        const file = {
            text: () =>
                new Promise<string>((resolve) => {
                    finishRead = resolve;
                }),
        };
        Object.defineProperty(input, 'files', { value: [file] });
        const listeners = vi.spyOn(input, 'addEventListener');
        const create = vi
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        vi.spyOn(input, 'click').mockImplementation(() => undefined);
        (playlistBackupService.importBackup as Mock).mockResolvedValue({
            imported: 1,
            merged: 0,
            skipped: 0,
            failed: 0,
            errors: [],
        });
        try {
            facade.importData(vi.fn());
            const change = listeners.mock.calls.find(
                ([name]) => name === 'change'
            )?.[1] as (event: Event) => Promise<void>;
            const running = change({ target: input } as unknown as Event);
            facade.importData(vi.fn());
            await facade.exportData(noWait);
            expect(create).toHaveBeenCalledTimes(1);
            expect(playlistBackupService.exportBackup).not.toHaveBeenCalled();
            expect(
                (
                    facade as unknown as { isImportingData: () => boolean }
                ).isImportingData()
            ).toBe(true);
            finishRead('{}');
            await running;
            expect(
                (
                    facade as unknown as { isImportingData: () => boolean }
                ).isImportingData()
            ).toBe(false);
        } finally {
            create.mockRestore();
        }
    });

    it.each([false, true])(
        'waits for source loading and rendering before returning focus (focus moved: %s)',
        async (moved) => {
            configure();
            const store = TestBed.inject(MockStore);
            const ready = store.overrideSelector(
                selectPlaylistsLoadingFlag,
                false
            );
            const trigger = document.createElement('button');
            const other = document.createElement('button');
            document.body.append(trigger, other);
            trigger.focus();
            const input = document.createElement('input');
            Object.defineProperty(input, 'files', {
                value: [{ text: () => Promise.resolve('{}') }],
            });
            const listeners = vi.spyOn(input, 'addEventListener');
            const create = vi
                .spyOn(document, 'createElement')
                .mockReturnValue(input);
            vi.spyOn(input, 'click').mockImplementation(() => undefined);
            (playlistBackupService.importBackup as Mock).mockResolvedValue({
                imported: 1,
                merged: 0,
                skipped: 0,
                failed: 0,
                errors: [],
            });
            try {
                facade.importData(vi.fn());
                trigger.disabled = true;
                other.focus();
                other.blur();
                const change = listeners.mock.calls.find(
                    ([name]) => name === 'change'
                )?.[1] as (event: Event) => Promise<void>;
                await change({ target: input } as unknown as Event);
                await new Promise<void>((done) =>
                    requestAnimationFrame(() => done())
                );
                expect(document.activeElement).not.toBe(trigger);
                trigger.disabled = false;
                if (moved) other.focus();
                ready.setResult(true);
                store.refreshState();
                TestBed.tick();
                expect(document.activeElement).toBe(moved ? other : trigger);
            } finally {
                create.mockRestore();
                trigger.remove();
                other.remove();
            }
        }
    );

    it('does not disclose file or storage contents when an import fails', async () => {
        configure();
        const input = document.createElement('input');
        Object.defineProperty(input, 'files', {
            value: [
                {
                    text: () =>
                        Promise.reject(new Error('private-fixture-value')),
                },
            ],
        });
        const listeners = vi.spyOn(input, 'addEventListener');
        const create = vi
            .spyOn(document, 'createElement')
            .mockReturnValue(input);
        vi.spyOn(input, 'click').mockImplementation(() => undefined);
        const log = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        try {
            facade.importData(vi.fn());
            const change = listeners.mock.calls.find(
                ([name]) => name === 'change'
            )?.[1] as (event: Event) => Promise<void>;
            await change({ target: input } as unknown as Event);
            const snack = TestBed.inject(
                LazySnackBar
            ) as unknown as LazySnackBarStub;
            expect(JSON.stringify(snack.open.mock.calls)).not.toContain(
                'private-fixture-value'
            );
            expect(JSON.stringify(log.mock.calls)).not.toContain(
                'private-fixture-value'
            );
        } finally {
            create.mockRestore();
            log.mockRestore();
        }
    });
});
