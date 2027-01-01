import { ipcMain } from 'electron';
import type {
    ProxyConfig,
    ProxyConfigState,
    ProxyTestResult,
    ResolvedProxy,
} from '@iptvnator/shared/interfaces';
import {
    PROXY_GET,
    PROXY_SET,
    PROXY_TEST,
} from '@iptvnator/shared/interfaces';
import {
    proxyPasswordIsSet,
    readProxyConfig,
    readProxyConfigError,
    resolveProxyConfig,
    writeProxyConfig,
} from '../services/proxy-config';
import { applyProxyToSession } from '../services/proxy-session.service';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { ensureProxyBridge } from '../services/proxy-bridge.service';

/** Neutral, stable host for the reachability probe (RFC 2606 example domain). */
const PROXY_TEST_URL = 'https://example.com';
const PROXY_TEST_TIMEOUT_MS = 10000;

export default class ProxyEvents {
    static bootstrapProxyEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

function currentState(): ProxyConfigState {
    return {
        config: readProxyConfig(),
        passwordSet: proxyPasswordIsSet(),
        error: readProxyConfigError(),
    };
}

ipcMain.handle(PROXY_GET, (): ProxyConfigState => currentState());

ipcMain.handle(
    PROXY_SET,
    async (_event, config: ProxyConfig): Promise<ProxyConfigState> => {
        writeProxyConfig(config);
        // Start or stop the player bridge before the renderer session is set:
        // a SOCKS-auth upstream points the renderer at the bridge's port.
        await ensureProxyBridge();
        await applyProxyToSession();
        return currentState();
    }
);

ipcMain.handle(
    PROXY_TEST,
    async (_event, config: ProxyConfig): Promise<ProxyTestResult> => {
        try {
            // Test the selection the user is editing, not the saved proxy
            // (issue #153, point 5): a manual selection routes through its own
            // resolved proxy, while Off/System override the ambient resolver so
            // the probe is direct or follows the environment proxy, never the
            // still-saved manual proxy.
            let overrideProxy: ResolvedProxy | 'off' | 'system';
            if (config.mode === 'manual') {
                const resolved = resolveProxyConfig(config);
                if (!resolved) {
                    return { ok: false, error: 'Enter a proxy URL to test.' };
                }
                overrideProxy = resolved;
            } else {
                overrideProxy = config.mode;
            }

            // System mode must probe the environment-proxied route a
            // system-mode playlist import takes, not a pinned-direct connection
            // (issue #153, point 6 — P2-B). With the default policy the probe
            // host is pinned and `pinRequestToValidatedAddresses` then sets
            // `proxy: false`, which overrides the intended System selection and
            // tests a direct hop — so the test can pass with an unreachable
            // proxy or fail when a working proxy is required. `resolveThroughProxy`
            // unpins the request (the same "go through the proxy, don't pin"
            // signal the per-hop proxied path uses) so the probe honours
            // `HTTPS_PROXY` exactly as the import would, while still rejecting
            // private/local probe targets. Off (direct) and Manual (its own
            // resolved proxy agent) keep the default policy and current behaviour.
            const policy =
                config.mode === 'system'
                    ? { resolveThroughProxy: true }
                    : {};

            const response = await requestWithValidatedRedirects(
                PROXY_TEST_URL,
                {
                    method: 'HEAD',
                    overrideProxy,
                    timeout: PROXY_TEST_TIMEOUT_MS,
                    // Inspect every status so a proxy rejection is classified
                    // below instead of thrown; redirects are followed by the
                    // request layer, so a success lands as 2xx.
                    validateStatus: () => true,
                },
                policy
            );

            // A 407 (and any other non-2xx/3xx) means the proxy rejected the
            // request, not that it works (issue #153, point 6). Connection
            // refusals, timeouts and TLS errors throw and are caught below.
            if (response.status >= 200 && response.status < 400) {
                return { ok: true, status: response.status };
            }
            return {
                ok: false,
                status: response.status,
                error:
                    response.status === 407
                        ? 'The proxy requires authentication (407).'
                        : `The proxy returned status ${response.status}.`,
            };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        }
    }
);
