import { installApplicationMenu } from './app/services/application-menu';
// Select persistence before eager imports (notably electron-conf) cache userData.
import './app/services/electron-profile-bootstrap';
import { app, BrowserWindow, ipcMain } from 'electron';
import App from './app/app';
import PlaylistOpenEvents from './app/events/playlist-open.events';
import SquirrelEvents from './app/events/squirrel.events';
import {
    isPerformanceCaptureEnabled,
    isSqlStatementCountEnabled,
    isStartupTraceEnabled,
    performanceCounters,
    trace,
    traceStartupPhase,
} from './app/services/debug-trace';
import { registerPerformanceCountersHandler } from './app/services/performance-counters';
import { countMainProcessSqlStatements } from './app/services/main-sql-statement-count';
import { readCompileCacheOutcome } from './app/services/compile-cache';
import { applyElectronNetworkDefaults } from './app/util/network-defaults';
import {
    setManualProxyResolver,
    setProxyModeProvider,
} from './app/util/validated-proxy';
import { readProxyMode, readResolvedProxy } from './app/services/proxy-config';
import {
    announceUnreadableProxy,
    applyProxyToSession,
    registerProxyLogin,
} from './app/services/proxy-session.service';
import { ensureProxyBridge } from './app/services/proxy-bridge.service';
import { disableDnsHttpsUpgrade } from './app/util/dns-https-upgrade';
import {
    handleDownloadArtworkProtocol,
    registerDownloadArtworkScheme,
} from './app/services/download-artwork-protocol';
import { registerStaticHeaderShims } from './app/services/request-header-overrides.service';
import WindowEvents from './app/events/window.events';
import { bootstrapWindowCloseGuard } from './app/services/window-close-guard.service';
import { environment } from './environments/environment';
import {
    createDeferredBootstrap,
    type DeferredBootstrap,
} from './app/startup/deferred-bootstrap';
import type {
    DeferredEventsHandles,
    DeferredEventsModule,
} from './app/startup/deferred-events';
import {
    isFrameCopyRuntimeUsable,
    isEmbeddedMpvSelectedAtLaunch,
    shouldUseFrameCopyEngineByDefault,
} from './app/services/embedded-mpv-frame-copy-platform.util';
import { isEmbeddedMpvFeatureEnabled } from './app/services/embedded-mpv-runtime-policy.util';
import { runEmbeddedMpvRuntimeDiagnosticOrContinue } from './app/services/embedded-mpv-runtime-diagnostic';
import { acquireSingleInstanceLock } from './app/services/single-instance';
import { registerQuitTeardown } from './app/startup/quit-teardown';
import {
    createPlaylistOpenRequest,
    extractPlaylistOpenRequestsFromArgv,
    playlistOpenRequests,
} from './app/services/playlist-open-request';
import {
    EMBEDDED_MPV_FRAME_COPY_LEGACY,
    EMBEDDED_MPV_NATIVE_VIEW,
    EMBEDDED_MPV_SELECTED,
    HOSTED_SERVER_ENABLED,
    store,
} from './app/services/store.service';
import {
    registerHostedServerEvents,
    restoreHostedServer,
    stopHostedServerOnQuit,
} from './app/services/hosted-server.service';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('App');

app.setName('iptvnator');
// Custom schemes can only be granted privileges before `ready`.
registerDownloadArtworkScheme();

traceStartupPhase('compile-cache', () => readCompileCacheOutcome());
// Before anything can open the shared database connection.
countMainProcessSqlStatements(
    performanceCounters,
    isSqlStatementCountEnabled()
);

// Before the first portal, playlist or update request leaves this process.
applyElectronNetworkDefaults((line) => {
    if (isStartupTraceEnabled()) {
        trace('startup', line);
    }
});

// Route every main-process validated request through the manual proxy when one
// is configured (issue #153). Worker threads cannot read the store, so they are
// handed the resolved proxy through their workerData instead.
setManualProxyResolver(() => readResolvedProxy());
// And let the request layer tell `off` (ignore env proxies) from `system`
// (follow env proxies) when no manual proxy applies (issue #153, point 6).
setProxyModeProvider(() => readProxyMode());

// Keep http:// streams on http:// even when the host publishes a DNS HTTPS
// record (Cloudflare-fronted panels without HTTPS answer 521, #1959).
disableDnsHttpsUpgrade(app.commandLine);

// Packaged Linux launchers force X11 via the .desktop entry
// (electron-builder `executableArgs`), but direct binary/AppImage launches
// from a terminal bypass that entry. Embedded MPV supports X11/XWayland
// only, and its support probe requires the ozone switch to be present, so
// mirror the launcher behavior here. Explicit user intent wins: both an
// --ozone-platform switch and the ELECTRON_OZONE_PLATFORM_HINT env var
// suppress the fallback.
if (
    process.platform === 'linux' &&
    !app.commandLine.hasSwitch('ozone-platform') &&
    !process.env.ELECTRON_OZONE_PLATFORM_HINT
) {
    app.commandLine.appendSwitch('ozone-platform', 'x11');
}

// The frame-copy embedded MPV engine must be decided before the main window
// exists: it relaxes the window sandbox for the preload frame pump, and
// webPreferences are fixed at window creation. Frame-copy is the default
// engine wherever its runtime is usable, but only while Embedded MPV is the
// saved player (mirrored into the main-process config store), so other users
// keep the sandbox; the Settings "compatibility mode" toggle keeps
// native-view. An explicitly set env var (including '0') always wins so
// dev/CI behavior stays scriptable.
const embeddedMpvSelected = isEmbeddedMpvSelectedAtLaunch(
    store.get(EMBEDDED_MPV_SELECTED),
    store.get(EMBEDDED_MPV_FRAME_COPY_LEGACY)
);
// Recorded so the preload argument and the renderer's report start from the
// same answer; the renderer corrects it if another player is saved.
if (embeddedMpvSelected && store.get(EMBEDDED_MPV_SELECTED) === undefined) {
    store.set(EMBEDDED_MPV_SELECTED, true);
}
if (
    isEmbeddedMpvFeatureEnabled() &&
    shouldUseFrameCopyEngineByDefault(
        {
            embeddedMpvSelected,
            nativeViewRequested:
                store.get(EMBEDDED_MPV_NATIVE_VIEW, false) === true,
        },
        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY,
        isFrameCopyRuntimeUsable
    )
) {
    process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';
}

/** Set once bootstrapAppEvents() arms the deferred group; read at quit. */
let deferredEvents: DeferredBootstrap<
    DeferredEventsModule,
    DeferredEventsHandles
> | null = null;

export default class Main {
    static initialize() {
        if (SquirrelEvents.handleEvents()) {
            // squirrel event handled (except first run event) and app will exit in 1000ms, so don't do anything else
            app.quit();
        }
    }

    static bootstrapApp() {
        traceStartupPhase('bootstrap-app');
        App.main(app, BrowserWindow);
    }

    /**
     * Everything the renderer may call before its first paint registers
     * here, synchronously, before the window loads. The rest lives in
     * app/startup/deferred-events.ts and is loaded inside the window's
     * `did-start-loading` listener (see deferred-bootstrap.ts for why that
     * still guarantees the handlers exist before any renderer invoke).
     */
    static async bootstrapAppEvents() {
        traceStartupPhase('bootstrap-events:start');
        // Only with IPTVNATOR_PERF_CAPTURE=1; the preload never exposes it.
        registerPerformanceCountersHandler(
            ipcMain,
            performanceCounters,
            isPerformanceCaptureEnabled()
        );

        const windowCloseGuard = bootstrapWindowCloseGuard((listener) =>
            App.onMainWindowCreated(listener)
        );
        App.onMainWindowCreated(installApplicationMenu);
        App.onMainWindowCreated(announceUnreadableProxy);
        registerStaticHeaderShims();
        // Before the renderer loads, so cached artwork never races a 404.
        handleDownloadArtworkProtocol();
        WindowEvents.bootstrapWindowEvents();
        PlaylistOpenEvents.bootstrapPlaylistOpenEvents();
        registerHostedServerEvents(() => App.mainWindow);
        if (store.get(HOSTED_SERVER_ENABLED, false))
            await restoreHostedServer();

        const deferred = createDeferredBootstrap<
            DeferredEventsModule,
            DeferredEventsHandles
        >({
            load: () =>
                import(
                    /* webpackChunkName: "deferred-events" */ './app/startup/deferred-events.js'
                ),
            run: (module) =>
                module.bootstrapDeferredEvents({
                    appVersion: environment.version,
                    windowCloseGuard,
                }),
            onTrigger: (source) => {
                traceStartupPhase('deferred-events:start', () => ({
                    source,
                }));
            },
            onDone: (durationMs) => {
                traceStartupPhase('deferred-events:done', () => ({
                    durationMs,
                }));
            },
            // The window is open by now; without this a missing chunk would
            // only show up as an unhandled rejection with no context.
            onError: (error) => {
                logger.error(
                    'Deferred main-process startup failed; portal, EPG, database and download handlers are unavailable:',
                    error
                );
                traceStartupPhase('deferred-events:failed', () => error);
            },
        });
        deferredEvents = deferred;
        deferred.armOn(App.mainWindow?.webContents);

        // Load the renderer only after the pre-paint handlers are registered.
        // The deferred group registers as soon as the navigation starts; the
        // fallback below covers a load that never gets that far. Its errors
        // surface through the awaited trigger(), so they are swallowed here.
        const loadingMainWindow = App.loadMainWindow();
        void loadingMainWindow
            .catch(() => undefined)
            .then(() => deferred.trigger())
            .catch(() => undefined);
        await loadingMainWindow;
        const { module, result } = await deferred.trigger();
        void result.appUpdateService.checkForUpdatesOnStartup();

        await module.finishStartupAfterFirstLoad();

        traceStartupPhase('bootstrap-events:done');

        // Hydrate process.env.PATH from the user's login shell now — after
        // the window has loaded and IPC handlers are live. The shell runs
        // asynchronously, so the main thread keeps serving the renderer
        // while it starts (about 1-2 s with a typical zsh profile). Worst
        // case: the user clicks an external player before it completes;
        // the spawn would still find MPV/VLC at any of the well-known paths
        // checked by getDefault*Path before falling back to bare-name PATH
        // lookup.
        module.scheduleDeferredFixPath();
    }
}

runEmbeddedMpvRuntimeDiagnosticOrContinue(process.argv, () => {
    // macOS never puts the opened file in argv — Launch Services delivers it
    // through `open-file`, which can fire before `whenReady`. Registering the
    // listener here (and calling preventDefault, or Electron logs a warning
    // and treats the event as unhandled) is the only way to catch a launch by
    // double-clicking a playlist in Finder.
    app.on('open-file', (event, filePath) => {
        event.preventDefault();
        playlistOpenRequests.enqueue(createPlaylistOpenRequest(filePath));
    });

    // Windows/Linux file associations and plain `iptvnator playlist.m3u`
    // launches arrive as arguments instead — one per file, since selecting
    // several playlists at once is a single launch. The renderer drains the
    // queue once it is ready.
    playlistOpenRequests.enqueueAll(
        extractPlaylistOpenRequestsFromArgv(process.argv)
    );

    // handle setup events as quickly as possible
    Main.initialize();

    // A second instance sharing this userData directory cannot take the
    // Chromium storage lock, so its renderer silently loses every settings
    // write. Focus the window that already owns the profile instead — or
    // re-create it, since on macOS the process outlives its last window.
    if (
        !acquireSingleInstanceLock(
            app,
            () => App.mainWindow,
            () => App.ensureMainWindow(),
            {
                // A second launch is also how the OS says "open this playlist
                // in the app you already have running". Its argv is the only
                // carrier for that, and it is relative to *its* cwd.
                onSecondInstance: (argv, workingDirectory) => {
                    playlistOpenRequests.enqueueAll(
                        extractPlaylistOpenRequestsFromArgv(
                            argv,
                            workingDirectory
                        )
                    );
                },
            }
        )
    ) {
        return;
    }

    // bootstrap app
    Main.bootstrapApp();

    // Bootstrap app events after Electron app is ready
    app.whenReady().then(async () => {
        traceStartupPhase('app.whenReady');
        // Apply the saved proxy to the default session and answer its proxy
        // authentication BEFORE the renderer loads or bootstrap issues its
        // first request (issue #153): otherwise the first portal/playlist/EPG
        // fetch and the renderer's own requests would bypass the configured
        // proxy. Read once here; PROXY_SET re-applies on change.
        registerProxyLogin(app);
        await ensureProxyBridge();
        await applyProxyToSession();
        await Main.bootstrapAppEvents();
    });

    // On 'will-quit', held until the DB worker drained its writes; see
    // quit-teardown.ts for why not 'before-quit'.
    registerQuitTeardown(app, {
        stopNow: stopHostedServerOnQuit,
        // Nothing to tear down when the deferred group never loaded.
        drain: () => deferredEvents?.module?.shutdownDeferredServices() ?? null,
    });
});
