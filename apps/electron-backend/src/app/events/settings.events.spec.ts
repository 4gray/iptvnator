import type { Settings } from '@iptvnator/shared/interfaces';

type ExternalPlayerArgumentsSetting = string | readonly unknown[];
type SettingsUpdatePayload = Omit<
    Partial<Settings>,
    | 'embeddedMpvNativeView'
    | 'language'
    | 'mpvPlayerArguments'
    | 'startupWindowMode'
    | 'vlcPlayerArguments'
> & {
    embeddedMpvNativeView?: boolean;
    language?: string;
    mpvPlayerArguments?: ExternalPlayerArgumentsSetting;
    startupWindowMode?: string;
    vlcPlayerArguments?: ExternalPlayerArgumentsSetting;
};
type SettingsUpdateHandler = (
    event: unknown,
    settings: SettingsUpdatePayload
) => unknown;

const SETTINGS_UPDATE = 'SETTINGS_UPDATE';
const STORE_KEYS = {
    APP_UPDATE_CHANNEL: 'APP_UPDATE_CHANNEL',
    EMBEDDED_MPV_AUTO_RECONNECT: 'EMBEDDED_MPV_AUTO_RECONNECT',
    EMBEDDED_MPV_EXTRA_OPTIONS: 'EMBEDDED_MPV_EXTRA_OPTIONS',
    EMBEDDED_MPV_NATIVE_VIEW: 'EMBEDDED_MPV_NATIVE_VIEW',
    EMBEDDED_MPV_SCREEN_RESOLUTION: 'EMBEDDED_MPV_SCREEN_RESOLUTION',
    EMBEDDED_MPV_SELECTED: 'EMBEDDED_MPV_SELECTED',
    MPV_PLAYER_ARGUMENTS: 'MPV_PLAYER_ARGUMENTS',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    STARTUP_WINDOW_MODE: 'STARTUP_WINDOW_MODE',
    PORTAL_CONNECTIVITY_GUARD: 'PORTAL_CONNECTIVITY_GUARD',
    VLC_PLAYER_ARGUMENTS: 'VLC_PLAYER_ARGUMENTS',
    VLC_REUSE_INSTANCE: 'VLC_REUSE_INSTANCE',
} as const;

const handlers = new Map<string, SettingsUpdateHandler>();
const mockStoreGet = jest.fn();
const mockStoreSet = jest.fn();
const mockUpdateSettings = jest.fn();
const mockApplyParentalLockState = jest.fn();
const mockIpcHandle = jest.fn(
    (channel: string, handler: SettingsUpdateHandler): void => {
        handlers.set(channel, handler);
    }
);

jest.mock('electron', () => ({
    ipcMain: {
        handle: mockIpcHandle,
    },
}));

jest.mock('../services/store.service', () => ({
    APP_UPDATE_CHANNEL: STORE_KEYS.APP_UPDATE_CHANNEL,
    APP_UPDATE_CHECK_ON_STARTUP: 'APP_UPDATE_CHECK_ON_STARTUP',
    EMBEDDED_MPV_AUTO_RECONNECT: STORE_KEYS.EMBEDDED_MPV_AUTO_RECONNECT,
    EMBEDDED_MPV_EXTRA_OPTIONS: STORE_KEYS.EMBEDDED_MPV_EXTRA_OPTIONS,
    EMBEDDED_MPV_NATIVE_VIEW: STORE_KEYS.EMBEDDED_MPV_NATIVE_VIEW,
    EMBEDDED_MPV_SCREEN_RESOLUTION: STORE_KEYS.EMBEDDED_MPV_SCREEN_RESOLUTION,
    EMBEDDED_MPV_SELECTED: STORE_KEYS.EMBEDDED_MPV_SELECTED,
    MPV_PLAYER_ARGUMENTS: STORE_KEYS.MPV_PLAYER_ARGUMENTS,
    MPV_REUSE_INSTANCE: STORE_KEYS.MPV_REUSE_INSTANCE,
    STARTUP_WINDOW_MODE: STORE_KEYS.STARTUP_WINDOW_MODE,
    PORTAL_CONNECTIVITY_GUARD: STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
    VLC_PLAYER_ARGUMENTS: STORE_KEYS.VLC_PLAYER_ARGUMENTS,
    VLC_REUSE_INSTANCE: STORE_KEYS.VLC_REUSE_INSTANCE,
    PARENTAL_LOCK_ENABLED: 'PARENTAL_LOCK_ENABLED',
    store: {
        get: mockStoreGet,
        set: mockStoreSet,
    },
}));

jest.mock('./parental-lock.events', () => ({
    applyParentalLockState: (...args: unknown[]) =>
        mockApplyParentalLockState(...args),
}));

jest.mock('../server/http-server', () => ({
    httpServer: {
        updateSettings: mockUpdateSettings,
    },
}));

describe('SETTINGS_UPDATE', () => {
    let consoleLogSpy: jest.SpiedFunction<typeof console.log>;
    let settingsUpdateHandler: SettingsUpdateHandler;

    beforeEach(async () => {
        handlers.clear();
        jest.resetModules();
        mockIpcHandle.mockClear();
        mockStoreGet.mockReset();
        mockStoreSet.mockReset();
        mockUpdateSettings.mockReset();
        mockApplyParentalLockState.mockReset().mockResolvedValue(undefined);
        mockStoreGet.mockImplementation(
            (_key: string, fallbackValue: unknown): unknown => fallbackValue
        );
        consoleLogSpy = jest
            .spyOn(console, 'info')
            .mockImplementation(() => undefined);

        await import('./settings.events');

        const registeredHandler = handlers.get(SETTINGS_UPDATE);
        if (!registeredHandler) {
            throw new Error(`Missing ipcMain handler for ${SETTINGS_UPDATE}`);
        }
        settingsUpdateHandler = registeredHandler;
    });

    afterEach(() => {
        jest.useRealTimers();
        consoleLogSpy.mockRestore();
    });

    it('restores the persisted preference before the renderer starts', async () => {
        mockStoreGet.mockReturnValue(false);
        const settingsEvents = (await import('./settings.events')).default;
        settingsEvents.bootstrapSettingsEvents();
        const guard = await import('../util/host-connectivity-guard');
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).toBeNull();
        settingsUpdateHandler({}, { portalConnectivityGuard: true });
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).not.toBeNull();
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
            true
        );
    });

    it('applies an opt-out immediately and preserves it through unrelated saves', async () => {
        const guard = await import('../util/host-connectivity-guard');
        settingsUpdateHandler({}, { portalConnectivityGuard: false });
        settingsUpdateHandler({}, { showCaptions: true });
        expect(
            guard.beginGuardedHostRequest('https://portal.example')
        ).toBeNull();
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.PORTAL_CONNECTIVITY_GUARD,
            false
        );
    });

    it('mirrors the parental lock switch and releases the worker only on switch-off', () => {
        // Off → on: persist; the renderer announces its own live state.
        settingsUpdateHandler({}, { parentalLockEnabled: true });
        expect(mockStoreSet).toHaveBeenCalledWith(
            'PARENTAL_LOCK_ENABLED',
            true
        );
        expect(mockApplyParentalLockState).not.toHaveBeenCalled();

        // An ordinary save carrying the unchanged flag must not re-lock a
        // worker the renderer believes is unlocked.
        mockStoreGet.mockImplementation((key: string, fallback: unknown) =>
            key === 'PARENTAL_LOCK_ENABLED' ? true : fallback
        );
        settingsUpdateHandler(
            {},
            { parentalLockEnabled: true, showCaptions: true }
        );
        expect(mockApplyParentalLockState).not.toHaveBeenCalled();

        // On → off: release at once.
        settingsUpdateHandler({}, { parentalLockEnabled: false });
        expect(mockStoreSet).toHaveBeenCalledWith(
            'PARENTAL_LOCK_ENABLED',
            false
        );
        expect(mockApplyParentalLockState).toHaveBeenCalledWith(false);
    });

    it('normalizes external-player arguments and preserves explicit false reuse settings', () => {
        settingsUpdateHandler(
            {},
            {
                mpvPlayerArguments: [' --screen=1 ', '', ' --hwdec=auto-safe '],
                mpvReuseInstance: false,
                vlcPlayerArguments:
                    ' --network-caching=1000 \r\n\n --fullscreen ',
                vlcReuseInstance: false,
            }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.MPV_PLAYER_ARGUMENTS, '--screen=1\n--hwdec=auto-safe'],
            [
                STORE_KEYS.VLC_PLAYER_ARGUMENTS,
                '--network-caching=1000\n--fullscreen',
            ],
            [STORE_KEYS.MPV_REUSE_INSTANCE, false],
            [STORE_KEYS.VLC_REUSE_INSTANCE, false],
        ]);
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('does not persist or reconcile an empty settings update', () => {
        settingsUpdateHandler({}, {});

        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet).not.toHaveBeenCalled();
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('mirrors the embedded MPV native-view compatibility mode', () => {
        settingsUpdateHandler({}, { embeddedMpvNativeView: true });

        expect(mockStoreSet).toHaveBeenCalledTimes(1);
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.EMBEDDED_MPV_NATIVE_VIEW,
            true
        );
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('remembers whether Embedded MPV is the saved player, writing only on change', () => {
        let stored = false;
        mockStoreGet.mockImplementation(() => stored);
        mockStoreSet.mockImplementation((_key: string, value: boolean) => {
            stored = value;
        });

        // The renderer reports the saved player on every load.
        settingsUpdateHandler({}, { player: 'videojs' as Settings['player'] });
        expect(mockStoreSet).not.toHaveBeenCalled();

        settingsUpdateHandler(
            {},
            { player: 'embedded-mpv' as Settings['player'] }
        );
        settingsUpdateHandler(
            {},
            { player: 'embedded-mpv' as Settings['player'] }
        );
        expect(mockStoreSet).toHaveBeenCalledTimes(1);
        expect(mockStoreSet).toHaveBeenLastCalledWith(
            STORE_KEYS.EMBEDDED_MPV_SELECTED,
            true
        );

        settingsUpdateHandler({}, { player: 'mpv' as Settings['player'] });
        expect(mockStoreSet).toHaveBeenLastCalledWith(
            STORE_KEYS.EMBEDDED_MPV_SELECTED,
            false
        );
    });

    it('mirrors the embedded MPV extra options in canonical form', () => {
        settingsUpdateHandler(
            {},
            { embeddedMpvExtraOptions: ' --hwdec = auto \r\n\nvo=null\n' }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.EMBEDDED_MPV_EXTRA_OPTIONS, 'hwdec=auto\nvo=null'],
        ]);
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('mirrors the embedded MPV auto-reconnect toggle as a boolean', () => {
        settingsUpdateHandler({}, { embeddedMpvAutoReconnect: false });
        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.EMBEDDED_MPV_AUTO_RECONNECT, false],
        ]);

        mockStoreSet.mockClear();
        settingsUpdateHandler({}, { embeddedMpvAutoReconnect: true });
        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.EMBEDDED_MPV_AUTO_RECONNECT, true],
        ]);
    });

    it('mirrors the screen-resolution rendering toggle as a boolean', () => {
        settingsUpdateHandler({}, { embeddedMpvScreenResolution: true });
        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.EMBEDDED_MPV_SCREEN_RESOLUTION, true],
        ]);

        mockStoreSet.mockClear();
        settingsUpdateHandler({}, { embeddedMpvScreenResolution: false });
        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.EMBEDDED_MPV_SCREEN_RESOLUTION, false],
        ]);
    });

    it('mirrors the startup window mode into the main-process store', () => {
        settingsUpdateHandler({}, { startupWindowMode: 'fullscreen' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.STARTUP_WINDOW_MODE, 'fullscreen'],
        ]);
        expect(mockUpdateSettings).not.toHaveBeenCalled();
    });

    it('normalizes an unknown startup window mode to normal instead of storing junk', () => {
        settingsUpdateHandler({}, { startupWindowMode: 'kiosk' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.STARTUP_WINDOW_MODE, 'normal'],
        ]);
    });

    it('mirrors the update channel into the main-process store and notifies the updater', async () => {
        const channelModule = await import('../services/app-update-channel');
        const listener = jest.fn();
        channelModule.onAppUpdateChannelChange(listener);

        settingsUpdateHandler({}, { updateChannel: 'nightly' });

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.APP_UPDATE_CHANNEL, 'nightly'],
        ]);
        expect(listener).toHaveBeenCalledWith('nightly');
    });

    it('normalizes an unknown update channel to stable and stays quiet when nothing changed', async () => {
        const channelModule = await import('../services/app-update-channel');
        const listener = jest.fn();
        channelModule.onAppUpdateChannelChange(listener);

        settingsUpdateHandler(
            {},
            {
                updateChannel: 'canary' as unknown as 'stable',
            }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            [STORE_KEYS.APP_UPDATE_CHANNEL, 'stable'],
        ]);
        expect(listener).not.toHaveBeenCalled();
    });

    it('mirrors the startup update check and reads only an explicit false as off', async () => {
        const channelModule = await import('../services/app-update-channel');

        settingsUpdateHandler({}, { checkForUpdatesOnStartup: false });
        settingsUpdateHandler(
            {},
            { checkForUpdatesOnStartup: 'no' as unknown as boolean }
        );

        expect(mockStoreSet.mock.calls).toEqual([
            ['APP_UPDATE_CHECK_ON_STARTUP', false],
            ['APP_UPDATE_CHECK_ON_STARTUP', true],
        ]);

        mockStoreGet.mockReturnValueOnce(false);
        expect(channelModule.readStoredAppUpdateCheckOnStartup()).toBe(false);
        mockStoreGet.mockReturnValueOnce(undefined);
        expect(channelModule.readStoredAppUpdateCheckOnStartup()).toBe(true);
    });

    it('reconciles an enabled remote-control update with the stored port', () => {
        mockStoreGet.mockImplementation(
            (key: string, fallbackValue: unknown): unknown =>
                key === 'remoteControlPort' ? 9988 : fallbackValue
        );

        settingsUpdateHandler({}, { remoteControl: true });

        expect(mockStoreGet.mock.calls).toEqual([['remoteControlPort', 8765]]);
        expect(mockStoreSet.mock.calls).toEqual([['remoteControl', true]]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(true, 9988);
    });

    it('returns remote-control startup failures to the settings caller', async () => {
        const failure = Object.assign(
            new Error('Port 9988 is already in use'),
            {
                code: 'EADDRINUSE',
            }
        );
        const update = Promise.reject(failure);
        void update.catch(() => undefined);
        mockUpdateSettings.mockReturnValue(update);

        await expect(
            Promise.resolve(settingsUpdateHandler({}, { remoteControl: true }))
        ).rejects.toBe(failure);
    });

    it('reconciles a remote-control port update with the stored enabled state', () => {
        mockStoreGet.mockImplementation(
            (key: string, fallbackValue: unknown): unknown =>
                key === 'remoteControl' ? true : fallbackValue
        );

        settingsUpdateHandler({}, { remoteControlPort: 9123 });

        expect(mockStoreGet.mock.calls).toEqual([['remoteControl', false]]);
        expect(mockStoreSet.mock.calls).toEqual([['remoteControlPort', 9123]]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(true, 9123);
    });

    it('preserves explicit false and zero remote-control values', () => {
        settingsUpdateHandler(
            {},
            { remoteControl: false, remoteControlPort: 0 }
        );

        expect(mockStoreGet).not.toHaveBeenCalled();
        expect(mockStoreSet.mock.calls).toEqual([
            ['remoteControl', false],
            ['remoteControlPort', 0],
        ]);
        expect(mockUpdateSettings).toHaveBeenCalledTimes(1);
        expect(mockUpdateSettings).toHaveBeenCalledWith(false, 0);
    });

    it('does not print a TMDB apiKey while retaining useful fields', () => {
        const apiKey = 'tmdb-settings-api-key-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                tmdb: { apiKey, enabled: true },
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(apiKey);
        expect(output).toContain('language');
        expect(output).toContain('de');
        expect(output).toContain('enabled');
    });

    it('does not print credentials embedded in embedded MPV extra options', () => {
        const headerSecret = 'embedded-mpv-header-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                embeddedMpvExtraOptions: `cache-secs=5\nhttp-header-fields=X-Playback-Key: ${headerSecret}`,
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(headerSecret);
        expect(output).toContain('language');
        expect(mockStoreSet).toHaveBeenCalledWith(
            STORE_KEYS.EMBEDDED_MPV_EXTRA_OPTIONS,
            `cache-secs=5\nhttp-header-fields=X-Playback-Key: ${headerSecret}`
        );
    });

    it('does not print credentials embedded in external player arguments', () => {
        const authorizationSecret = 'player-authorization-secret';
        const cookieSecret = 'player-cookie-secret';

        settingsUpdateHandler(
            {},
            {
                language: 'de',
                mpvPlayerArguments: `--http-header-fields=Authorization: Bearer ${authorizationSecret}`,
                vlcPlayerArguments: `--http-referrer=https://example.com --http-cookie=Cookie: ${cookieSecret}`,
            }
        );

        const output = JSON.stringify(consoleLogSpy.mock.calls);
        expect(output).not.toContain(authorizationSecret);
        expect(output).not.toContain(cookieSecret);
        expect(output).toContain('language');
        expect(output).toContain('de');
    });
});
