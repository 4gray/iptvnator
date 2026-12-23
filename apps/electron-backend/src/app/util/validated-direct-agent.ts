import type { AxiosRequestConfig } from 'axios';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { observeAgentSocketConnections } from '@iptvnator/shared/host-health';
import { getProxyForUrl } from 'proxy-from-env';

/**
 * Give a forced-direct hop its own native agent when it has none, so the
 * connection ignores Node's environment proxy (issue #153, point 6 — P2-A).
 *
 * `proxy: false` disables only axios' own `proxy-from-env` handling. Node's
 * `--use-env-proxy` additionally replaces `http.globalAgent` / `https.globalAgent`
 * with an environment-proxy agent, so a hop that carries no explicit agent still
 * tunnels through `HTTP_PROXY` / `HTTPS_PROXY` via the global agent despite
 * `proxy: false`. An agent the process constructs itself is never that global
 * agent and connects directly, so filling the gap with a plain `http.Agent` /
 * `https.Agent` makes the direct hop truly direct even under `--use-env-proxy`.
 * Pinned hops and factory-built (HTTPS playlist) hops already carry their own
 * explicit agent and are left untouched; only the unpinned path with no agent —
 * an `allowPrivateNetworks` playlist fetch over plain HTTP, whose factory
 * supplies no `createHttpAgent` — reaches this gap. Only the agent for the hop's
 * protocol is filled, matching how pinning installs a single agent.
 */
export function forceNativeDirectAgent(
    config: AxiosRequestConfig,
    url: URL
): AxiosRequestConfig {
    if (url.protocol === 'https:') {
        return config.httpsAgent
            ? config
            : { ...config, httpsAgent: new HttpsAgent() };
    }
    return config.httpAgent
        ? config
        : { ...config, httpAgent: new HttpAgent() };
}

/**
 * Whether axios would route `url` through an environment proxy. The very
 * resolution axios' http adapter performs (`proxy-from-env`, the same pinned
 * package): `<protocol>_proxy` / `all_proxy` in either case with the same
 * lowercase-then-uppercase fallback, and `no_proxy` exemptions honoured — a
 * LAN portal listed there connects directly and keeps its observer.
 */
function environmentProxiesUrl(url: URL): boolean {
    return getProxyForUrl(url.href) !== '';
}

/** Report the hop's own connection, unless an environment proxy carries it. */
export function observeHopConnections(
    config: AxiosRequestConfig,
    url: URL,
    onConnect: (() => void) | undefined
): AxiosRequestConfig {
    if (!onConnect) {
        return config;
    }
    // Unpinned requests keep axios' environment proxy support. Through a
    // proxy the observed socket connects to the proxy, not the portal, and a
    // proxy that accepts TCP but cannot reach the portal would then pass as
    // the portal answering. No observer there: such requests keep reporting
    // their timeouts as host-level, exactly as before the hook existed.
    if (config.proxy !== false && environmentProxiesUrl(url)) {
        return config;
    }

    if (url.protocol === 'https:') {
        return {
            ...config,
            httpsAgent: observeAgentSocketConnections(
                config.httpsAgent ?? new HttpsAgent(),
                onConnect
            ),
        };
    }

    return {
        ...config,
        httpAgent: observeAgentSocketConnections(
            config.httpAgent ?? new HttpAgent(),
            onConnect
        ),
    };
}
