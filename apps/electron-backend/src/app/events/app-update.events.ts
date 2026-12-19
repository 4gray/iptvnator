import { ipcMain } from 'electron';
import {
    ElectronBridgeAppUpdateReleaseNotes,
    ElectronBridgeAppUpdateReleaseNotesRequest,
    ElectronBridgeAppUpdateStatus,
} from '@iptvnator/shared/interfaces';
import { AppUpdateService } from '../services/app-update.service';
import { handleBridgeInvoke } from './bridge-invoke-handler';

export interface AppUpdateServiceContract {
    getStatus(): ElectronBridgeAppUpdateStatus;
    checkForUpdates(): Promise<ElectronBridgeAppUpdateStatus>;
    downloadUpdate(): Promise<ElectronBridgeAppUpdateStatus>;
    installUpdate(): ElectronBridgeAppUpdateStatus;
    getReleaseNotes(
        request?: ElectronBridgeAppUpdateReleaseNotesRequest
    ): Promise<ElectronBridgeAppUpdateReleaseNotes>;
}

export default class AppUpdateEvents {
    static bootstrapAppUpdateEvents(
        service: AppUpdateServiceContract | AppUpdateService
    ): Electron.IpcMain {
        handleBridgeInvoke(ipcMain, 'getAppUpdateStatus', () =>
            service.getStatus()
        );
        handleBridgeInvoke(ipcMain, 'checkForAppUpdate', () =>
            service.checkForUpdates()
        );
        handleBridgeInvoke(ipcMain, 'downloadAppUpdate', () =>
            service.downloadUpdate()
        );
        handleBridgeInvoke(ipcMain, 'installAppUpdate', () =>
            service.installUpdate()
        );
        handleBridgeInvoke(
            ipcMain,
            'getAppUpdateReleaseNotes',
            (_event, request) => service.getReleaseNotes(request)
        );

        return ipcMain;
    }
}
