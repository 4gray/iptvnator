/**
 * Wiring order of the deferred main-process bootstrap. Every collaborator is
 * replaced: the module under test only decides what runs, and in which order.
 */
import type { AppUpdateServiceOptions } from '../services/app-update.service';
import { DB_WORKER_PREWARM_DISABLE_ENV } from './database-worker-prewarm';
import { LAZY_MAIN_MODULES_DISABLE_ENV } from './lazy-main-modules';

const mockOrder: string[] = [];
const mockStep = (name: string) =>
    jest.fn(() => {
        mockOrder.push(name);
    });
const mockEvents = (method: string, name: string) => ({
    __esModule: true,
    default: { [method]: mockStep(name) },
});

const mockAutoUpdater = { name: 'auto-updater' };

jest.mock('axios', () => {
    mockOrder.push('axios-evaluated');
    return { __esModule: true, default: {} };
});
jest.mock('electron', () => ({ app: {} }));
jest.mock('electron-updater', () => {
    mockOrder.push('electron-updater-evaluated');
    return { autoUpdater: mockAutoUpdater };
});
jest.mock('../app', () => ({
    __esModule: true,
    default: { mainWindow: null, onMainWindowCreated: jest.fn() },
}));
jest.mock('../events/app-update.events', () =>
    mockEvents('bootstrapAppUpdateEvents', 'app-update')
);
jest.mock('../events/connectivity-guard.events', () => ({
    registerConnectivityGuardHandlers: mockStep('connectivity-guard'),
}));
jest.mock('../events/database.events', () =>
    mockEvents('bootstrapDatabaseEvents', 'database')
);
jest.mock('../events/database/downloads.events', () => ({
    setMainWindow: jest.fn(),
}));
jest.mock('../events/database/recording-broadcast', () => ({
    setRecordingsMainWindow: jest.fn(),
}));
jest.mock('../events/electron.events', () =>
    mockEvents('bootstrapElectronEvents', 'electron')
);
jest.mock('../events/embedded-mpv.events', () => ({
    ...mockEvents('bootstrapEmbeddedMpvEvents', 'embedded-mpv'),
    shutdownEmbeddedMpv: jest.fn(),
}));
jest.mock('../events/epg.events', () =>
    mockEvents('bootstrapEpgEvents', 'epg')
);
jest.mock('../events/m3u-source-probe', () => ({
    registerM3uSourceProbe: mockStep('m3u-source-probe'),
}));
jest.mock('../events/mpv-ipc-endpoint', () => ({
    disposePrivatePlayerIpcEndpoints: jest.fn(),
}));
jest.mock('../events/mpv-session.service', () => ({
    shutdownMpvSession: jest.fn(),
}));
jest.mock('../events/parental-lock.events', () =>
    mockEvents('bootstrapParentalLockEvents', 'parental-lock')
);
jest.mock('../events/player.events', () =>
    mockEvents('bootstrapPlayerEvents', 'player')
);
jest.mock('../events/playlist.events', () =>
    mockEvents('bootstrapPlaylistEvents', 'playlist')
);
jest.mock('../events/proxy.events', () =>
    mockEvents('bootstrapProxyEvents', 'proxy')
);
jest.mock('../events/remote-control.events', () =>
    mockEvents('bootstrapRemoteControlEvents', 'remote-control')
);
jest.mock('../events/settings.events', () =>
    mockEvents('bootstrapSettingsEvents', 'settings')
);
jest.mock('../events/shared.events', () =>
    mockEvents('bootstrapSharedEvents', 'shared')
);
jest.mock('../events/source-probe-control', () => ({
    registerSourceProbeCancellation: mockStep('source-probe-control'),
}));
jest.mock('../events/source-sync.events', () => ({
    registerSourceSyncEvents: mockStep('source-sync'),
}));
jest.mock('../events/stalker.events', () =>
    mockEvents('bootstrapStalkerEvents', 'stalker')
);
jest.mock('../events/stream-probe', () => ({
    registerStreamProbeHandlers: mockStep('stream-probe'),
}));
jest.mock('../events/vlc-session.service', () => ({
    shutdownVlcSession: jest.fn(),
}));
jest.mock('../events/xtream.events', () =>
    mockEvents('bootstrapXtreamEvents', 'xtream')
);
jest.mock('../services/app-update-channel', () => ({
    onAppUpdateChannelChange: jest.fn(),
    readStoredAppUpdateChannel: jest.fn(() => 'stable'),
    readStoredAppUpdateCheckOnStartup: jest.fn(() => true),
}));
jest.mock('../services/app-update.service', () => ({
    AppUpdateService: jest.fn(),
}));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: { prewarm: mockStep('database-worker-prewarm') },
    epgSearchWorkerClient: {},
}));
jest.mock('../services/epg-read-worker-client', () => ({
    epgReadWorkerClient: {},
}));
jest.mock('../services/hosted-server.service', () => ({
    stopHostedServerForRestart: jest.fn(),
}));
jest.mock('./finish-startup', () => ({
    finishStartupAfterFirstLoad: jest.fn(),
}));
jest.mock('./login-shell-path', () => ({
    scheduleDeferredFixPath: jest.fn(),
}));

/** Runs the bootstrap on a fresh module registry; returns what the update service got. */
async function bootstrap(): Promise<AppUpdateServiceOptions> {
    const { bootstrapDeferredEvents } = await import('./deferred-events');
    const { AppUpdateService } = await import('../services/app-update.service');
    bootstrapDeferredEvents({
        appVersion: '0.0.0-test',
        windowCloseGuard: {
            allowNextClose: jest.fn(),
            revokeAllowedClose: jest.fn(),
        } as never,
    });
    return jest.mocked(AppUpdateService).mock.calls[0][0];
}

describe('deferred main-process bootstrap wiring', () => {
    const savedKillSwitch = process.env[DB_WORKER_PREWARM_DISABLE_ENV];

    beforeEach(() => {
        mockOrder.length = 0;
        delete process.env[DB_WORKER_PREWARM_DISABLE_ENV];
        delete process.env[LAZY_MAIN_MODULES_DISABLE_ENV];
        jest.resetModules();
    });

    afterAll(() => {
        if (savedKillSwitch === undefined) {
            delete process.env[DB_WORKER_PREWARM_DISABLE_ENV];
        } else {
            process.env[DB_WORKER_PREWARM_DISABLE_ENV] = savedKillSwitch;
        }
    });

    it('starts the database worker only after the parental lock state is set', async () => {
        await bootstrap();

        // A worker is seeded with the lock state of the moment it is created,
        // and bootstrapParentalLockEvents() is what sets that state.
        expect(mockOrder).toContain('parental-lock');
        expect(mockOrder.indexOf('database-worker-prewarm')).toBeGreaterThan(
            mockOrder.indexOf('parental-lock')
        );
    });

    it('starts the database worker once, after every handler group is registered', async () => {
        await bootstrap();

        expect(
            mockOrder.filter((step) => step === 'database-worker-prewarm')
        ).toHaveLength(1);
        expect(mockOrder.at(-1)).toBe('database-worker-prewarm');
    });

    it('registers every handler without evaluating axios or electron-updater', async () => {
        await bootstrap();

        expect(mockOrder).toContain('xtream');
        expect(mockOrder).not.toContain('axios-evaluated');
        expect(mockOrder).not.toContain('electron-updater-evaluated');
    });

    it('hands the update service a loader that evaluates electron-updater when called', async () => {
        const { updater } = await bootstrap();

        expect(typeof updater).toBe('function');
        expect((updater as () => unknown)()).toBe(mockAutoUpdater);
        expect(mockOrder.at(-1)).toBe('electron-updater-evaluated');
    });

    it('evaluates both modules with the bootstrap when their kill switch is set', async () => {
        process.env[LAZY_MAIN_MODULES_DISABLE_ENV] = '1';

        await bootstrap();

        expect(mockOrder.slice(0, 2)).toEqual([
            'axios-evaluated',
            'electron-updater-evaluated',
        ]);
    });

    it('leaves the worker to the first request when the kill switch is set', async () => {
        process.env[DB_WORKER_PREWARM_DISABLE_ENV] = '1';

        await bootstrap();

        expect(mockOrder).toContain('database');
        expect(mockOrder).not.toContain('database-worker-prewarm');
    });
});
