import { resolveEmbeddedMpvSessionOptionArguments } from '@iptvnator/shared/interfaces';
import { embeddedMpvAutosyncOption } from './embedded-mpv-autosync-script';
import {
    EMBEDDED_MPV_AUTO_RECONNECT,
    EMBEDDED_MPV_EXTRA_OPTIONS,
    EMBEDDED_MPV_SCREEN_RESOLUTION,
    store,
} from './store.service';

/**
 * Per-session knobs captured when an embedded MPV session is created. They
 * come from the main-process settings mirror (see `store.service.ts`), so a
 * settings change applies to the next session, never to a running one.
 *
 * Read here rather than inside `EmbeddedMpvNativeService`: the config store
 * is constructed at module load and would drag electron-conf into every
 * consumer of the service, including its unit tests.
 */
export interface EmbeddedMpvSessionOptions {
    /**
     * `key=value` lines the addon applies after its built-in options: the
     * network defaults first, then the user's allowed lines.
     */
    extraOptions: string[];
    /** Reload a dropped stream automatically (see `embedded-mpv-reconnect.ts`). */
    autoReconnect: boolean;
    /**
     * Frame-copy only: render at the video's own size while no subtitles
     * are shown (see "Frame-Copy Engine" in embedded-mpv-native.md).
     */
    renderAtVideoSize?: boolean;
}

export function readEmbeddedMpvSessionOptions(): EmbeddedMpvSessionOptions {
    return {
        extraOptions: withAutosyncScript(
            resolveEmbeddedMpvSessionOptionArguments(
                store.get(EMBEDDED_MPV_EXTRA_OPTIONS, '')
            )
        ),
        autoReconnect: store.get(EMBEDDED_MPV_AUTO_RECONNECT, true) !== false,
        renderAtVideoSize:
            store.get(EMBEDDED_MPV_SCREEN_RESOLUTION, false) !== true,
    };
}

/**
 * Loads the subtitle auto-sync script (see `embedded-mpv-autosync.lua.ts`)
 * ahead of the user's options; a user `scripts=` line replaces it.
 *
 * Only the Windows runtime ships libmpv with Lua: the macOS and Linux
 * runtime builders configure `-Dlua=disabled`, where the option would only
 * make mpv log an unknown script type.
 */
export function withAutosyncScript(
    options: string[],
    platform: NodeJS.Platform = process.platform
): string[] {
    if (platform !== 'win32') {
        return options;
    }
    const script = embeddedMpvAutosyncOption();
    return script ? [script, ...options] : options;
}
