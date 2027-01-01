import { resolveEmbeddedMpvSessionOptionArguments } from '@iptvnator/shared/interfaces';
import {
    EMBEDDED_MPV_AUTO_RECONNECT,
    EMBEDDED_MPV_EXTRA_OPTIONS,
    EMBEDDED_MPV_SCREEN_RESOLUTION,
    store,
} from './store.service';
import { getPlayerProxyUrl } from './proxy-bridge.service';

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
    const userOptions = resolveEmbeddedMpvSessionOptionArguments(
        store.get(EMBEDDED_MPV_EXTRA_OPTIONS, '')
    );
    // The bridge's http-proxy goes in the network-default slot, before the
    // user's own lines, so a user duplicate still wins (issue #153, point 4).
    const proxyUrl = getPlayerProxyUrl();
    return {
        extraOptions: proxyUrl
            ? [`http-proxy=${proxyUrl}`, ...userOptions]
            : userOptions,
        autoReconnect: store.get(EMBEDDED_MPV_AUTO_RECONNECT, true) !== false,
        renderAtVideoSize:
            store.get(EMBEDDED_MPV_SCREEN_RESOLUTION, false) !== true,
    };
}
