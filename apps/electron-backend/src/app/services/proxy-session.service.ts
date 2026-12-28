import { app, session, type BrowserWindow } from 'electron';
import {
    APP_MENU_ACTION,
    type ElectronBridgeAppMenuAction,
    type ProxyConfig,
} from '@iptvnator/shared/interfaces';
import {
    readProxyConfig,
    readProxyConfigError,
    readResolvedProxy,
} from './proxy-config';
import { getPlayerProxyUrl } from './proxy-bridge.service';

/**
 * Applies the manual proxy to the renderer (issue #153): the HTML5 player,
 * hls.js/mpegts and channel logos all run in Chromium and follow the session
 * proxy. The main-process request layer is handled separately by the agent
 * factory; this module only drives the renderer session and answers its proxy
 * authentication.
 */

/**
 * Where the renderer is sent while `proxy.json` cannot be read: the discard
 * port on loopback, so every remote request fails instead of leaving directly.
 * Chromium never proxies loopback and `file:` URLs, so the app itself loads.
 */
const BLOCKED_PROXY_RULES = 'http://127.0.0.1:9';

/** Translate the stored configuration into an Electron session proxy config. */
function toSessionProxyConfig(
    config: ProxyConfig | null
): Electron.ProxyConfig {
    if (!config || config.mode === 'system') {
        // System keeps today's behaviour: the renderer follows the OS proxy.
        return { mode: 'system' };
    }
    if (config.mode === 'off') {
        return { mode: 'direct' };
    }

    // Manual. Chromium is given the proxy host without credentials: HTTP/HTTPS
    // proxy authentication is answered by the `login` handler below. Chromium
    // cannot authenticate SOCKS5 at all, so a SOCKS upstream with a username is
    // routed through the local bridge, which authenticates it (issue #153,
    // point 3). The players (external and embedded mpv/VLC) always use the
    // bridge; see `proxy-bridge.service.ts`.
    const url = new URL(config.url as string);
    const bridgeUrl = getPlayerProxyUrl();
    if (url.protocol.startsWith('socks') && config.username && bridgeUrl) {
        const bridgeBypass = (config.bypass ?? []).join(',');
        return {
            proxyRules: bridgeUrl,
            ...(bridgeBypass ? { proxyBypassRules: bridgeBypass } : {}),
        };
    }
    // Scheme-qualify every rule: a bare `host` makes Chromium treat an HTTPS
    // proxy as plain HTTP and lose TLS to the proxy (issue #153, point 5).
    const rules = url.protocol.startsWith('socks')
        ? `socks5://${url.host}`
        : url.protocol === 'https:'
          ? `https://${url.host}`
          : `http://${url.host}`;
    const bypass = (config.bypass ?? []).join(',');
    return {
        proxyRules: rules,
        ...(bypass ? { proxyBypassRules: bypass } : {}),
    };
}

/** Push the current stored proxy onto a session (the default one by default). */
export async function applyProxyToSession(
    sess: Electron.Session = session.defaultSession
): Promise<void> {
    await sess.setProxy(
        readProxyConfigError()
            ? { proxyRules: BLOCKED_PROXY_RULES }
            : toSessionProxyConfig(readProxyConfig())
    );
}

/**
 * Tell the user after each window load that requests are blocked by an
 * unreadable `proxy.json`. This reuses the menu channel because its preload
 * listener already holds an action until Angular subscribes, so a healthy
 * start costs no extra call.
 */
export function announceUnreadableProxy(window: BrowserWindow): void {
    window.webContents.on('did-finish-load', () => {
        if (window.isDestroyed() || !readProxyConfigError()) return;
        const action: ElectronBridgeAppMenuAction = 'proxy-unreadable';
        window.webContents.send(APP_MENU_ACTION, action);
    });
}

let loginRegistered = false;

/**
 * Whether a proxy authentication challenge came from the configured proxy.
 * The challenge carries the proxy `host`/`port`; a mismatch means it belongs
 * to a proxy the user has since switched away from, so it is left unanswered.
 * A `url` that does not parse, or that carries no explicit port, matches on
 * host alone rather than silently answering everything.
 */
export function proxyChallengeMatches(
    url: string,
    authInfo: { host: string; port: number }
): boolean {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (host !== authInfo.host) return false;
    if (parsed.port && Number(parsed.port) !== authInfo.port) return false;
    return true;
}

/**
 * Answers the renderer's HTTP/HTTPS manual-proxy authentication. Site (non
 * proxy) logins are left to Electron's default handling, and a proxy with no
 * stored username is left unanswered so Chromium can surface its own dialog.
 */
export function registerProxyLogin(application: Electron.App = app): void {
    if (loginRegistered) return;
    loginRegistered = true;
    application.on(
        'login',
        (event, _webContents, _details, authInfo, callback) => {
            if (!authInfo.isProxy) return;
            const proxy = readResolvedProxy();
            if (!proxy?.username) return;
            // Only answer a challenge from the currently configured proxy. A
            // proxy switch can leave an outstanding request to the previous
            // proxy whose delayed challenge must not receive the new proxy's
            // credentials (and site logins never reach here: isProxy gates it).
            if (!proxyChallengeMatches(proxy.url, authInfo)) return;
            event.preventDefault();
            callback(proxy.username, proxy.password ?? '');
        }
    );
}
