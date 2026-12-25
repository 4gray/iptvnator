import type { Mock } from 'vitest';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { DataService } from '@iptvnator/services';
import {
    ELECTRON_BRIDGE_APP_UPDATE_STATUSES,
    ElectronBridgeAppUpdateStatus,
} from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MockProvider } from 'ng-mocks';
import { NEVER, of, throwError } from 'rxjs';
import { ElectronServiceStub } from '@iptvnator/workspace/runtime/data-access/testing';
import { AppUpdateReleaseNotesDialogComponent } from '@iptvnator/workspace/release-notes/ui';
import { SettingsAppUpdateFacade } from './settings-app-update.facade';
import { SettingsAppVersionService } from './settings-app-version.service';
import {
    createElectronStub,
    DEFAULT_APP_UPDATE_STATUS,
} from './test-stubs/settings-test-harness.stub';

/** The retry loop is deliberately private; tests drive it directly. */
interface SettingsAppUpdateFacadePrivateTestApi {
    loadStatus(): Promise<void>;
    waitForRetry(): Promise<void>;
}

describe('SettingsAppUpdateFacade', () => {
    let facade: SettingsAppUpdateFacade;
    let matDialog: MatDialog;
    let dataService: DataService;
    let translate: TranslateService;
    const originalElectron = window.electron;
    const getReleases = vi.fn();

    /** Lets the facade's async status load settle */
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    const privateApi = (): SettingsAppUpdateFacadePrivateTestApi =>
        facade as unknown as SettingsAppUpdateFacadePrivateTestApi;

    beforeEach(() => {
        window.electron = createElectronStub();
        getReleases.mockReset().mockReturnValue(of([{ name: '1.0.0' }]));

        TestBed.configureTestingModule({
            providers: [
                SettingsAppUpdateFacade,
                { provide: DataService, useClass: ElectronServiceStub },
                MockProvider(MatDialog, { open: vi.fn() }),
                SettingsAppVersionService,
                { provide: HttpClient, useValue: { get: getReleases } },
            ],
            imports: [TranslateModule.forRoot()],
        });

        facade = TestBed.inject(SettingsAppUpdateFacade);
        matDialog = TestBed.inject(MatDialog);
        dataService = TestBed.inject(DataService);
        translate = TestBed.inject(TranslateService);
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('loads the desktop app update status and subscribes to status pushes', async () => {
        const pushedStatus: ElectronBridgeAppUpdateStatus = {
            ...DEFAULT_APP_UPDATE_STATUS,
            latestVersion: '0.23.0',
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Available,
        };

        facade.init();
        await flush();

        // The last subscriber is the facade's own — AppUpdateInstallService
        // (injected by the facade) also subscribes at construction time.
        const statusCalls = (window.electron.onAppUpdateStatusChange as Mock)
            .mock.calls;
        const statusHandler = statusCalls[statusCalls.length - 1][0] as (
            status: ElectronBridgeAppUpdateStatus
        ) => void;
        statusHandler(pushedStatus);

        expect(window.electron.getAppUpdateStatus).toHaveBeenCalledTimes(1);
        expect(facade.status()).toEqual(pushedStatus);
    });

    it('stops listening for status pushes once disposed', () => {
        const unsubscribe = vi.fn();
        (window.electron.onAppUpdateStatusChange as Mock).mockReturnValue(
            unsubscribe
        );

        facade.init();
        facade.dispose();

        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('retries the initial app update status load when IPC handlers are still starting', async () => {
        const retriedStatus: ElectronBridgeAppUpdateStatus = {
            ...DEFAULT_APP_UPDATE_STATUS,
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Unsupported,
            supportedSelfUpdate: false,
        };
        (window.electron.getAppUpdateStatus as Mock)
            .mockReset()
            .mockRejectedValueOnce(new Error('No handler registered'))
            .mockResolvedValueOnce(retriedStatus);
        vi.spyOn(privateApi(), 'waitForRetry').mockResolvedValue(undefined);

        await privateApi().loadStatus();

        expect(window.electron.getAppUpdateStatus).toHaveBeenCalledTimes(2);
        expect(facade.status()).toEqual(retriedStatus);
    });

    it('waits for the desktop app update bridge method before loading status', async () => {
        const retriedStatus: ElectronBridgeAppUpdateStatus = {
            ...DEFAULT_APP_UPDATE_STATUS,
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Unsupported,
            supportedSelfUpdate: false,
        };
        delete (window.electron as Partial<typeof window.electron>)
            .getAppUpdateStatus;
        let retryCount = 0;
        const getStatus = vi.fn().mockResolvedValue(retriedStatus);
        vi.spyOn(privateApi(), 'waitForRetry').mockImplementation(async () => {
            retryCount += 1;

            if (retryCount === 1) {
                window.electron.getAppUpdateStatus = getStatus;
            }
        });

        await privateApi().loadStatus();

        expect(retryCount).toBe(1);
        expect(getStatus).toHaveBeenCalledTimes(1);
        expect(facade.status()).toEqual(retriedStatus);
    });

    it('forwards app update actions to the desktop bridge', async () => {
        await facade.checkForAppUpdate();
        await facade.downloadAppUpdate();
        await facade.installAppUpdate();

        expect(window.electron.checkForAppUpdate).toHaveBeenCalledTimes(1);
        expect(window.electron.downloadAppUpdate).toHaveBeenCalledTimes(1);
        expect(window.electron.installAppUpdate).toHaveBeenCalledTimes(1);
    });

    it('opens the manual release URL from unsupported update status', () => {
        const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
        facade.status.set({
            ...DEFAULT_APP_UPDATE_STATUS,
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Unsupported,
            supportedSelfUpdate: false,
        });

        facade.openManualAppUpdate();

        expect(openSpy).toHaveBeenCalledWith(
            DEFAULT_APP_UPDATE_STATUS.manualDownloadUrl,
            '_blank',
            'noreferrer'
        );
    });

    it('opens release notes dialog for the latest update version', () => {
        const openSpy = vi.spyOn(matDialog, 'open').mockReturnValue({
            afterClosed: () => of(false),
        } as unknown as ReturnType<MatDialog['open']>);
        facade.status.set({
            ...DEFAULT_APP_UPDATE_STATUS,
            latestVersion: '0.23.0',
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Available,
        });

        facade.openReleaseNotes();

        expect(openSpy).toHaveBeenCalledWith(
            AppUpdateReleaseNotesDialogComponent,
            expect.objectContaining({
                data: {
                    initialVersion: '0.23.0',
                },
            })
        );
    });

    it('opens release notes dialog for the current version when no update is available', () => {
        const openSpy = vi.spyOn(matDialog, 'open').mockReturnValue({
            afterClosed: () => of(false),
        } as unknown as ReturnType<MatDialog['open']>);
        facade.status.set({
            ...DEFAULT_APP_UPDATE_STATUS,
            latestVersion: '0.21.0',
            release: {
                version: '0.21.0',
            },
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.NotAvailable,
        });

        facade.openReleaseNotes();

        expect(openSpy).toHaveBeenCalledWith(
            AppUpdateReleaseNotesDialogComponent,
            expect.objectContaining({
                data: {
                    initialVersion: DEFAULT_APP_UPDATE_STATUS.currentVersion,
                    fallbackToLatest: true,
                },
            })
        );
    });

    describe('Installed version without the release check', () => {
        it('shows the installed version before GitHub answers', () => {
            getReleases.mockReturnValue(NEVER);

            facade.checkAppVersion();
            expect(getReleases).toHaveBeenCalledTimes(1);

            expect(facade.version()).toBe('1.0.0');
            expect(facade.updateMessage()).toBe('');
        });

        it('keeps the installed version when GitHub cannot be reached', async () => {
            getReleases.mockReturnValue(
                throwError(() => new Error('rate limit exceeded'))
            );

            facade.checkAppVersion();
            expect(getReleases).toHaveBeenCalledTimes(1);
            // An unhandled observable error is rethrown on a timer.
            await flush();

            expect(facade.version()).toBe('1.0.0');
            expect(facade.updateMessage()).toBe('');
        });
    });

    describe('Version check', () => {
        const latestVersion = '1.0.0';
        const currentVersion = '0.1.0';

        beforeEach(() => {
            vi.spyOn(translate, 'instant').mockImplementation((key) => {
                if (key === 'SETTINGS.NEW_VERSION_AVAILABLE') {
                    return 'New version available';
                }
                if (key === 'SETTINGS.LATEST_VERSION') {
                    return 'Latest version installed';
                }
                return key;
            });
        });

        it('should return true if version is outdated', () => {
            vi.spyOn(dataService, 'getAppVersion').mockReturnValue(
                currentVersion
            );

            expect(facade.isCurrentVersionOutdated(latestVersion)).toBe(true);
        });

        it('should update notification message if version is outdated', () => {
            vi.spyOn(dataService, 'getAppVersion').mockReturnValue(
                currentVersion
            );

            facade.showVersionInformation(latestVersion);

            expect(facade.updateMessage()).toBe('New version available: 1.0.0');
            expect(translate.instant).toHaveBeenCalledWith(
                'SETTINGS.NEW_VERSION_AVAILABLE'
            );
        });

        it('reports the installed version as current when it matches', () => {
            vi.spyOn(dataService, 'getAppVersion').mockReturnValue(
                latestVersion
            );

            facade.showVersionInformation(latestVersion);

            expect(facade.updateMessage()).toBe('Latest version installed');
            expect(facade.version()).toBe(latestVersion);
        });

        it('rewords the version note after a language switch on this page', () => {
            (translate.instant as Mock).mockRestore();
            translate.setTranslation('en', {
                SETTINGS: { LATEST_VERSION: 'Latest version installed' },
            });
            translate.setTranslation('ru', {
                SETTINGS: { LATEST_VERSION: 'Установлена последняя версия' },
            });
            translate.use('en');
            vi.spyOn(dataService, 'getAppVersion').mockReturnValue(
                latestVersion
            );

            facade.showVersionInformation(latestVersion);
            expect(facade.updateMessage()).toBe('Latest version installed');

            translate.use('ru');

            expect(facade.updateMessage()).toBe('Установлена последняя версия');
        });
    });
});
