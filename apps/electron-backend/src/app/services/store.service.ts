import { Conf } from 'electron-conf/main';
import { getElectronConfigDirectory } from '@iptvnator/shared/database/path-utils';
import type {
    AppUpdateChannel,
    HostedServerMode,
    HostedServerStatus,
    StartupWindowMode,
} from '@iptvnator/shared/interfaces';

export const WINDOW_BOUNDS = 'WINDOW_BOUNDS';
/** App-wide zoom, as the raw Electron zoom level (0 is default). */
export const ZOOM_LEVEL = 'ZOOM_LEVEL';
export const MPV_PLAYER_PATH = 'MPV_PLAYER_PATH';
export const MPV_PLAYER_ARGUMENTS = 'MPV_PLAYER_ARGUMENTS';
export const VLC_PLAYER_PATH = 'VLC_PLAYER_PATH';
export const VLC_PLAYER_ARGUMENTS = 'VLC_PLAYER_ARGUMENTS';
export const MPV_REUSE_INSTANCE = 'MPV_REUSE_INSTANCE';
export const VLC_REUSE_INSTANCE = 'VLC_REUSE_INSTANCE';

/**
 * Embedded MPV native-view compatibility mode: opts out of the frame-copy
 * engine, which is the default wherever its runtime is usable (macOS arm64,
 * Windows, Linux x64). Lives in the main process config file because it must
 * be readable synchronously before the BrowserWindow is created — frame-copy
 * relaxes the window sandbox for its preload frame pump, which cannot change
 * after window creation. The earlier opt-in key `EMBEDDED_MPV_FRAME_COPY` is
 * no longer read: nearly every install held an explicit `false` there
 * without the user ever choosing it.
 */
export const EMBEDDED_MPV_NATIVE_VIEW = 'EMBEDDED_MPV_NATIVE_VIEW';
/**
 * Whether Embedded MPV is the saved video player, mirrored from the
 * renderer's settings (on load and on every player change). Frame-copy
 * relaxes the window sandbox, so the window is created that way only for
 * users who chose this player; absent means another player.
 */
export const EMBEDDED_MPV_SELECTED = 'EMBEDDED_MPV_SELECTED';
/**
 * The earlier opt-in for the frame-copy engine, no longer written. Read once
 * on the first launch after updating, before the renderer has reported the
 * saved player: `true` was only ever stored for users who switched the
 * engine on, so they start with frame-copy right away.
 */
export const EMBEDDED_MPV_FRAME_COPY_LEGACY = 'EMBEDDED_MPV_FRAME_COPY';
/**
 * Window presentation at launch (`normal` / `maximized` / `fullscreen`).
 * Mirrored here from the renderer's settings by the SETTINGS_UPDATE handler
 * for the same reason as the frame-copy flag: `initMainWindow` needs it
 * synchronously, before any renderer exists to ask.
 */
export const STARTUP_WINDOW_MODE = 'STARTUP_WINDOW_MODE';

/** Desktop portal request cooldown; absent means enabled. */
export const PORTAL_CONNECTIVITY_GUARD = 'PORTAL_CONNECTIVITY_GUARD';

/**
 * Parental lock feature switch, mirrored from the renderer's settings by the
 * SETTINGS_UPDATE handler. Read when the database worker starts and when a
 * renderer reloads or dies, so the SQLite reads are locked before any page
 * has announced its lock state. Absent means off.
 */
export const PARENTAL_LOCK_ENABLED = 'PARENTAL_LOCK_ENABLED';

/**
 * Update channel (`stable` / `nightly`). Mirrored here from the renderer's
 * settings by the SETTINGS_UPDATE handler because the startup update check
 * runs before the renderer's IndexedDB settings are reachable; absent means
 * `stable`. Read and written only through `app-update-channel.ts`.
 */
export const APP_UPDATE_CHANNEL = 'APP_UPDATE_CHANNEL';

/**
 * Whether the startup update check runs. Mirrored from
 * `Settings.checkForUpdatesOnStartup` for the same reason as the channel;
 * absent means on. Read and written only through `app-update-channel.ts`.
 */
export const APP_UPDATE_CHECK_ON_STARTUP = 'APP_UPDATE_CHECK_ON_STARTUP';

/**
 * Local XMLTV files the EPG importer may read: every path the native picker
 * returned plus every hand-typed path the user allowed in the main-process
 * confirmation (`epg-local-source-authorizer.ts`). Owned by main, never by
 * the renderer, because the renderer is what this list defends against.
 */
export const TRUSTED_LOCAL_EPG_SOURCES = 'TRUSTED_LOCAL_EPG_SOURCES';

/**
 * Extra libmpv options for embedded sessions, one "key=value" per line, as
 * typed in Settings > Playback. Mirrored here by the SETTINGS_UPDATE handler
 * because sessions are created in the main process, where the renderer's
 * IndexedDB settings are unreachable. Turned into addon arguments by
 * `readEmbeddedMpvSessionOptions()`.
 */
export const EMBEDDED_MPV_EXTRA_OPTIONS = 'EMBEDDED_MPV_EXTRA_OPTIONS';

/**
 * Whether a dropped embedded MPV stream is reloaded automatically. Same
 * mirror as above; absent means enabled.
 */
export const EMBEDDED_MPV_AUTO_RECONNECT = 'EMBEDDED_MPV_AUTO_RECONNECT';

/**
 * Frame-copy engine renders at viewport size even without subtitles
 * (`Settings.embeddedMpvScreenResolution`). Same mirror; absent means off.
 */
export const EMBEDDED_MPV_SCREEN_RESOLUTION = 'EMBEDDED_MPV_SCREEN_RESOLUTION';

export const HOSTED_SERVER_ENABLED = 'HOSTED_SERVER_ENABLED';

export const HOSTED_SERVER_LAN_ADDRESS = 'HOSTED_SERVER_LAN_ADDRESS';
export const HOSTED_SERVER_MODE = 'HOSTED_SERVER_MODE';
export const HOSTED_SERVER_CONFIGURATIONS = 'HOSTED_SERVER_CONFIGURATIONS';
export const HOSTED_SERVER_INSTANCE_ID = 'HOSTED_SERVER_INSTANCE_ID';

export type StoreType = {
    [HOSTED_SERVER_LAN_ADDRESS]: string;
    [HOSTED_SERVER_MODE]: HostedServerMode;
    [HOSTED_SERVER_CONFIGURATIONS]: NonNullable<
        HostedServerStatus['savedConfigurations']
    >;
    [HOSTED_SERVER_INSTANCE_ID]: string;
    [HOSTED_SERVER_ENABLED]: boolean;
    [WINDOW_BOUNDS]: Electron.Rectangle;
    [ZOOM_LEVEL]: number;
    [MPV_PLAYER_PATH]: string;
    [MPV_PLAYER_ARGUMENTS]: string;
    [VLC_PLAYER_PATH]: string;
    [VLC_PLAYER_ARGUMENTS]: string;
    [MPV_REUSE_INSTANCE]: boolean;
    [VLC_REUSE_INSTANCE]: boolean;
    [EMBEDDED_MPV_NATIVE_VIEW]: boolean;
    [EMBEDDED_MPV_SELECTED]: boolean;
    [EMBEDDED_MPV_FRAME_COPY_LEGACY]: boolean;
    [EMBEDDED_MPV_EXTRA_OPTIONS]: string;
    [EMBEDDED_MPV_AUTO_RECONNECT]: boolean;
    [EMBEDDED_MPV_SCREEN_RESOLUTION]: boolean;
    [STARTUP_WINDOW_MODE]: StartupWindowMode;
    [PORTAL_CONNECTIVITY_GUARD]: boolean;
    [PARENTAL_LOCK_ENABLED]: boolean;
    [APP_UPDATE_CHANNEL]: AppUpdateChannel;
    [APP_UPDATE_CHECK_ON_STARTUP]: boolean;
    [TRUSTED_LOCAL_EPG_SOURCES]: string[];
};

// Export singleton store instance
const electronConfigDirectory = getElectronConfigDirectory();
const storeOptions = electronConfigDirectory
    ? { dir: electronConfigDirectory }
    : {};

export const store = new Conf<StoreType>(storeOptions);
