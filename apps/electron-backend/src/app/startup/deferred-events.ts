/**
 * Main-process work that only has to exist once the renderer has started
 * loading: portal, EPG, download, player, probe, remote-control and update
 * IPC, the database, and the recovery passes that follow the first load.
 *
 * main.ts loads this module through a dynamic import inside the main
 * window's `did-start-loading` listener (see deferred-bootstrap.ts), so the
 * heavy dependencies it pulls in (drizzle-orm, better-sqlite3) are evaluated
 * while the renderer parses and runs its own bundle instead of before the
 * window can load at all. The page load still waits for that evaluation, so
 * what a launch does not need right away stays out of it: axios is loaded by
 * the first request and electron-updater by the first update check (see
 * lazy-main-modules.ts).
 *
 * Keep `bootstrapDeferredEvents()` synchronous: the guarantee that no
 * renderer `invoke` finds a missing handler depends on it.
 */
import { app } from 'electron';
import { registerM3uSourceProbe } from '../events/m3u-source-probe';
import { registerSourceProbeCancellation } from '../events/source-probe-control';
import App from '../app';
import DatabaseEvents from '../events/database.events';
import { setMainWindow as setDownloadsMainWindow } from '../events/database/downloads.events';
import { setRecordingsMainWindow } from '../events/database/recording-broadcast';
import ElectronEvents from '../events/electron.events';
import EmbeddedMpvEvents, {
    shutdownEmbeddedMpv,
} from '../events/embedded-mpv.events';
import EpgEvents from '../events/epg.events';
import AppUpdateEvents from '../events/app-update.events';
import { disposePrivatePlayerIpcEndpoints } from '../events/mpv-ipc-endpoint';
import { shutdownMpvSession } from '../events/mpv-session.service';
import PlayerEvents from '../events/player.events';
import { shutdownVlcSession } from '../events/vlc-session.service';
import PlaylistEvents from '../events/playlist.events';
import ParentalLockEvents from '../events/parental-lock.events';
import RemoteControlEvents from '../events/remote-control.events';
import SettingsEvents from '../events/settings.events';
import ProxyEvents from '../events/proxy.events';
import SharedEvents from '../events/shared.events';
import StalkerEvents from '../events/stalker.events';
import XtreamEvents from '../events/xtream.events';
import { registerStreamProbeHandlers } from '../events/stream-probe';
import { registerConnectivityGuardHandlers } from '../events/connectivity-guard.events';
import { AppUpdateService } from '../services/app-update.service';
import {
    onAppUpdateChannelChange,
    readStoredAppUpdateCheckOnStartup,
    readStoredAppUpdateChannel,
} from '../services/app-update-channel';
import {
    databaseWorkerClient,
    epgSearchWorkerClient,
} from '../services/database-worker-client';
import { epgReadWorkerClient } from '../services/epg-read-worker-client';
import type { bootstrapWindowCloseGuard } from '../services/window-close-guard.service';
import { prewarmDatabaseWorker } from './database-worker-prewarm';
import { finishStartupAfterFirstLoad } from './finish-startup';
import {
    evaluateLazyMainModulesIfDisabled,
    loadAutoUpdater,
} from './lazy-main-modules';
import { scheduleDeferredFixPath } from './login-shell-path';
import { stopHostedServerForRestart } from '../services/hosted-server.service';
import { registerSourceSyncEvents } from '../events/source-sync.events';

export { scheduleDeferredFixPath };

export interface DeferredEventsContext {
    readonly appVersion: string;
    readonly windowCloseGuard: ReturnType<typeof bootstrapWindowCloseGuard>;
}

export interface DeferredEventsHandles {
    readonly appUpdateService: AppUpdateService;
}

export function bootstrapDeferredEvents(
    context: DeferredEventsContext
): DeferredEventsHandles {
    const { windowCloseGuard } = context;
    evaluateLazyMainModulesIfDisabled();
    const appUpdateService = new AppUpdateService({
        app,
        appVersion: context.appVersion,
        channel: readStoredAppUpdateChannel(),
        checkOnStartup: readStoredAppUpdateCheckOnStartup,
        getMainWindow: () => App.mainWindow,
        updater: loadAutoUpdater,
        // quitAndInstall() closes the windows before 'before-quit' fires
        // (macOS), so without this an armed close guard would intercept
        // the install's window close and strand the update.
        prepareQuit: () => windowCloseGuard.allowNextClose(),
        cancelPreparedQuit: () => windowCloseGuard.revokeAllowedClose(),
    });
    AppUpdateEvents.bootstrapAppUpdateEvents(appUpdateService);
    onAppUpdateChannelChange((channel) => appUpdateService.setChannel(channel));

    ElectronEvents.bootstrapElectronEvents();
    EmbeddedMpvEvents.bootstrapEmbeddedMpvEvents();
    PlaylistEvents.bootstrapPlaylistEvents();
    SharedEvents.bootstrapSharedEvents();
    PlayerEvents.bootstrapPlayerEvents();
    SettingsEvents.bootstrapSettingsEvents();
    ProxyEvents.bootstrapProxyEvents();
    ParentalLockEvents.bootstrapParentalLockEvents();
    StalkerEvents.bootstrapStalkerEvents();
    XtreamEvents.bootstrapXtreamEvents();
    registerStreamProbeHandlers();
    registerM3uSourceProbe();
    registerSourceProbeCancellation();
    registerConnectivityGuardHandlers();
    registerSourceSyncEvents(async () => {
        await stopHostedServerForRestart();
        await shutdownDeferredServices();
    });
    DatabaseEvents.bootstrapDatabaseEvents();
    EpgEvents.bootstrapEpgEvents();
    RemoteControlEvents.bootstrapRemoteControlEvents();
    // Last, and after bootstrapParentalLockEvents() in particular: a worker
    // is seeded with the parental lock state of the moment it is created.
    prewarmDatabaseWorker(databaseWorkerClient);

    // Keep the downloads broadcaster bound to the live window. macOS can
    // rebuild the window while the process runs, and a stale reference
    // silently swallows every DOWNLOADS_UPDATE_EVENT.
    App.onMainWindowCreated(setDownloadsMainWindow);
    App.onMainWindowCreated(setRecordingsMainWindow);

    return { appUpdateService };
}

export { finishStartupAfterFirstLoad };

/**
 * Tears down sessions and the DB worker; safe when nothing was started.
 * Resolves once the worker drained the writes it accepted and closed SQLite,
 * within the worker client's bounded budgets; never rejects.
 */
export function shutdownDeferredServices(): Promise<void> {
    shutdownEmbeddedMpv();
    shutdownMpvSession();
    shutdownVlcSession();
    disposePrivatePlayerIpcEndpoints();
    // Reads can be abandoned on exit so they never delay the writer's drain.
    void epgSearchWorkerClient.shutdown(true).catch(() => undefined);
    void epgReadWorkerClient.shutdown(true).catch(() => undefined);
    return databaseWorkerClient.drainAndShutdown();
}

/** The module shape main.ts receives from its dynamic import. */
export type DeferredEventsModule = {
    readonly bootstrapDeferredEvents: typeof bootstrapDeferredEvents;
    readonly finishStartupAfterFirstLoad: typeof finishStartupAfterFirstLoad;
    readonly scheduleDeferredFixPath: typeof scheduleDeferredFixPath;
    readonly shutdownDeferredServices: typeof shutdownDeferredServices;
};
