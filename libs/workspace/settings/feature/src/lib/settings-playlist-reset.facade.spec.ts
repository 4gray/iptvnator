import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { MatDialog } from '@angular/material/dialog';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectIsEpgAvailable,
} from '@iptvnator/m3u-state';
import {
    ChannelFramesService,
    ParentalLockService,
    DatabaseService,
    PlaylistsService,
    PlaylistStorageBackend,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MockProvider } from 'ng-mocks';
import { of } from 'rxjs';
import { SettingsPlaylistResetFacade } from './settings-playlist-reset.facade';
import { SettingsSnackbarService } from './settings-snackbar.service';
import {
    createDialogRef,
    createElectronStub,
    createPlaylistMeta,
    LazySnackBarStub,
} from './test-stubs/settings-test-harness.stub';

const ERROR_TOAST = expect.objectContaining({
    politeness: 'assertive',
    panelClass: expect.arrayContaining(['app-notification--error']),
});
const SUCCESS_TOAST = expect.objectContaining({
    politeness: 'polite',
    panelClass: expect.arrayContaining(['app-notification--success']),
});

describe('SettingsPlaylistResetFacade', () => {
    let facade: SettingsPlaylistResetFacade;
    let matDialog: MatDialog;
    let databaseService: DatabaseService;
    let playlistsService: PlaylistsService;
    let store: Store;
    let mockStore: MockStore;
    let snackBar: LazySnackBarStub;
    let translate: TranslateService;
    const originalElectron = window.electron;

    /** The component normally supplies a paint frame; tests skip the wait */
    const noWait = () => Promise.resolve();

    function setPlaylists(playlists: PlaylistMeta[]): void {
        mockStore.overrideSelector(selectAllPlaylistsMeta, playlists);
        mockStore.refreshState();
    }

    beforeEach(() => {
        window.electron = createElectronStub();

        TestBed.configureTestingModule({
            providers: [
                SettingsPlaylistResetFacade,
                SettingsSnackbarService,
                MockProvider(MatDialog, { open: vi.fn() }),
                { provide: LazySnackBar, useClass: LazySnackBarStub },
                MockProvider(DatabaseService, {
                    createOperationId: vi.fn().mockReturnValue('delete-all-op'),
                    deleteAllPlaylists: vi.fn().mockResolvedValue(true),
                }),
                MockProvider(PlaylistsService, {
                    removeAll: vi.fn().mockReturnValue(of(undefined)),
                }),
                MockProvider(ParentalLockService, {
                    clearAllLocks: vi.fn().mockResolvedValue(true),
                }),
                MockProvider(ChannelFramesService, {
                    clear: vi.fn().mockResolvedValue(undefined),
                }),
                MockProvider(PlaylistStorageBackend, {
                    kind: vi.fn().mockReturnValue('indexeddb'),
                }),
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: [] },
                        { selector: selectIsEpgAvailable, value: false },
                    ],
                }),
            ],
            imports: [TranslateModule.forRoot()],
        });

        facade = TestBed.inject(SettingsPlaylistResetFacade);
        matDialog = TestBed.inject(MatDialog);
        databaseService = TestBed.inject(DatabaseService);
        playlistsService = TestBed.inject(PlaylistsService);
        store = TestBed.inject(Store);
        mockStore = TestBed.inject(MockStore);
        snackBar = TestBed.inject(LazySnackBar) as unknown as LazySnackBarStub;
        translate = TestBed.inject(TranslateService);
        vi.spyOn(translate, 'instant').mockImplementation(
            (key: string | string[], params?: Record<string, number>) =>
                key === 'SETTINGS.REMOVE_ALL_PROGRESS'
                    ? `${params?.['current']}/${params?.['total']}`
                    : key
        );
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('rewords the removal progress after a language switch mid-run', () => {
        (translate.instant as Mock).mockRestore();
        translate.setTranslation('en', {
            SETTINGS: { REMOVE_ALL_IN_PROGRESS: 'Removing playlists…' },
        });
        translate.setTranslation('ru', {
            SETTINGS: { REMOVE_ALL_IN_PROGRESS: 'Удаление плейлистов…' },
        });
        translate.use('en');
        facade.isRemovingAllPlaylists.set(true);

        expect(facade.removeAllProgressLabel()).toBe('Removing playlists…');

        translate.use('ru');

        expect(facade.removeAllProgressLabel()).toBe('Удаление плейлистов…');
    });

    it('refuses the global wipe when there are no playlists', () => {
        setPlaylists([]);

        expect(facade.deleteSummary().total).toBe(0);
        expect(facade.canRemoveAll()).toBe(false);

        facade.confirmAndRemoveAll(noWait);

        expect(matDialog.open).not.toHaveBeenCalled();
    });

    it('opens the dedicated delete-all dialog with the current playlist type summary', () => {
        setPlaylists([
            createPlaylistMeta({ _id: 'm3u-1' }),
            createPlaylistMeta({
                _id: 'xtream-1',
                serverUrl: 'http://xtream.example',
            }),
            createPlaylistMeta({
                _id: 'stalker-1',
                macAddress: '00:11:22:33:44:55',
            }),
        ]);
        const openSpy = vi
            .spyOn(matDialog, 'open')
            .mockReturnValue(createDialogRef(false));

        facade.confirmAndRemoveAll(noWait);

        expect(facade.deleteSummary()).toEqual({
            total: 3,
            m3u: 1,
            xtream: 1,
            stalker: 1,
        });
        expect(openSpy).toHaveBeenCalledWith(
            expect.any(Function),
            expect.objectContaining({
                data: {
                    summary: {
                        total: 3,
                        m3u: 1,
                        xtream: 1,
                        stalker: 1,
                    },
                },
            })
        );
    });

    it('tracks Electron delete-all progress and dispatches store cleanup after success', async () => {
        setPlaylists([
            createPlaylistMeta({ _id: 'm3u-1' }),
            createPlaylistMeta({
                _id: 'xtream-1',
                serverUrl: 'http://xtream.example',
            }),
        ]);
        const dispatchSpy = vi.spyOn(store, 'dispatch');
        vi.spyOn(matDialog, 'open').mockReturnValue(createDialogRef(true));

        let resolveDelete: (value: boolean) => void = () => undefined;
        (databaseService.deleteAllPlaylists as Mock).mockImplementation(
            ({
                onEvent,
            }: {
                onEvent?: (event: {
                    operation: string;
                    status: string;
                    current?: number;
                    total?: number;
                }) => void;
            }) => {
                onEvent?.({
                    operation: 'delete-all-playlists',
                    status: 'progress',
                    current: 3,
                    total: 7,
                });

                return new Promise<boolean>((resolve) => {
                    resolveDelete = resolve;
                });
            }
        );

        facade.confirmAndRemoveAll(noWait);
        await Promise.resolve();

        expect(facade.isRemovingAllPlaylists()).toBe(true);
        expect(facade.removeAllProgressLabel()).toBe('3/7');
        expect(databaseService.deleteAllPlaylists).toHaveBeenCalledWith(
            expect.objectContaining({
                operationId: 'delete-all-op',
                onEvent: expect.any(Function),
            })
        );

        resolveDelete(true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(facade.isRemovingAllPlaylists()).toBe(false);
        expect(facade.removeAllProgress()).toBeNull();
        expect(dispatchSpy).toHaveBeenCalledWith(
            PlaylistActions.removeAllPlaylists()
        );
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.PLAYLISTS_REMOVED',
            undefined,
            SUCCESS_TOAST
        );
    });

    it('falls back to PlaylistsService.removeAll outside Electron', async () => {
        window.electron = undefined as unknown as typeof window.electron;
        setPlaylists([createPlaylistMeta({ _id: 'browser-m3u' })]);
        const dispatchSpy = vi.spyOn(store, 'dispatch');
        vi.spyOn(matDialog, 'open').mockReturnValue(createDialogRef(true));

        facade.confirmAndRemoveAll(noWait);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(playlistsService.removeAll).toHaveBeenCalled();
        expect(databaseService.deleteAllPlaylists).not.toHaveBeenCalled();
        // Bulk deletion skips the per-source cleanup, so frames go here.
        expect(TestBed.inject(ChannelFramesService).clear).toHaveBeenCalled();
        expect(
            TestBed.inject(ParentalLockService).clearAllLocks
        ).toHaveBeenCalled();
        expect(dispatchSpy).toHaveBeenCalledWith(
            PlaylistActions.removeAllPlaylists()
        );
    });

    it('leaves shared-source lock cleanup to the conditional source deletions', async () => {
        vi.spyOn(
            TestBed.inject(PlaylistStorageBackend),
            'kind'
        ).mockReturnValue('server');
        setPlaylists([createPlaylistMeta({ _id: 'shared-source' })]);
        vi.spyOn(matDialog, 'open').mockReturnValue(createDialogRef(true));

        facade.confirmAndRemoveAll(noWait);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(databaseService.deleteAllPlaylists).toHaveBeenCalled();
        expect(
            TestBed.inject(ParentalLockService).clearAllLocks
        ).not.toHaveBeenCalled();
    });

    it('surfaces a failure snackbar when the wipe reports no success', async () => {
        setPlaylists([createPlaylistMeta({ _id: 'm3u-1' })]);
        (databaseService.deleteAllPlaylists as Mock).mockResolvedValue(false);
        vi.spyOn(matDialog, 'open').mockReturnValue(createDialogRef(true));
        vi.spyOn(console, 'error').mockImplementation(() => undefined);

        facade.confirmAndRemoveAll(noWait);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        expect(facade.isRemovingAllPlaylists()).toBe(false);
        // Nothing was deleted, so the locks stay.
        expect(
            TestBed.inject(ParentalLockService).clearAllLocks
        ).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'SETTINGS.PLAYLISTS_REMOVE_FAILED',
            'CLOSE',
            ERROR_TOAST
        );
    });
});
