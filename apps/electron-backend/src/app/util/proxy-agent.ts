import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import type { ValidatedRequestAgentFactory } from './validated-axios';

/**
 * Builds the proxy agents that the validated request layer injects when a
 * manual proxy is on (issue #153).
 *
 * The agents a proxy produces resolve the target hostname at the proxy, not
 * locally: a SOCKS agent on a `socks5h` URL, and an HTTP/HTTPS agent over
 * `CONNECT`. That is exactly what point 2 of the issue asks for — no local
 * lookup while a proxy is on — so the factory ignores the pinned-DNS `lookup`
 * the request layer passes for direct connections. The caller is responsible
 * for turning off address pinning and the connect observer for a proxied
 * request; this module only makes the agents.
 */

/**
 * Whether `url` should go through the proxy, or bypass it and connect directly.
 *
 * The bypass list follows the same shape as the environment `no_proxy` the
 * request layer already honours: `*` bypasses everything, a leading-dot entry
 * (`.example.com`) matches that domain and its subdomains, and any other entry
 * matches the host exactly or as a dotted suffix. An optional `:port` suffix
 * restricts the entry to that port.
 */
export function proxyAppliesToUrl(proxy: ResolvedProxy, url: URL): boolean {
    const host = url.hostname.replace(/\.$/, '').toLowerCase();
    const port =
        url.port || (url.protocol === 'https:' ? '443' : '80');

    for (const raw of proxy.bypass) {
        const entry = raw.trim().toLowerCase();
        if (!entry) continue;
        if (entry === '*') return false;

        const [pattern, patternPort] = entry.split(':');
        if (patternPort && patternPort !== port) continue;

        const needle = pattern.replace(/^\*?\./, '.').replace(/^\.?/, '.');
        const haystack = `.${host}`;
        if (host === pattern || haystack.endsWith(needle)) return false;
    }
    return true;
}

/** The proxy URL with credentials embedded, as the agent libraries expect. */
function proxyUrlWithCredentials(proxy: ResolvedProxy): string {
    const url = new URL(proxy.url);
    if (proxy.username) url.username = encodeURIComponent(proxy.username);
    if (proxy.password) url.password = encodeURIComponent(proxy.password);
    return url.href;
}

function isSocks(proxy: ResolvedProxy): boolean {
    return new URL(proxy.url).protocol.startsWith('socks');
}

/**
 * A {@link ValidatedRequestAgentFactory} that routes every hop through
 * `proxy`. SOCKS uses one agent for both schemes; an HTTP/HTTPS proxy uses the
 * matching `CONNECT` agent per scheme.
 *
 * The agent-base agents these libraries return are `http.Agent` subclasses, so
 * they satisfy the factory's `http.Agent` / `https.Agent` return contract and
 * axios' agent options at runtime; the cast records that intent for the
 * compiler, which types the https libraries' agents as plain `http.Agent`.
 */
export function createProxyAgentFactory(
    proxy: ResolvedProxy
): ValidatedRequestAgentFactory {
    const proxyUrl = proxyUrlWithCredentials(proxy);

    if (isSocks(proxy)) {
        const makeAgent = () =>
            new SocksProxyAgent(proxyUrl) as unknown as HttpsAgent;
        return {
            createHttpAgent: () => makeAgent() as unknown as HttpAgent,
            createHttpsAgent: () => makeAgent(),
        };
    }

    return {
        createHttpAgent: () =>
            new HttpProxyAgent(proxyUrl) as unknown as HttpAgent,
        createHttpsAgent: () =>
            new HttpsProxyAgent(proxyUrl) as unknown as HttpsAgent,
    };
}
