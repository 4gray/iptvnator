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
/**
 * Split a bypass entry into its host and optional port, bracket-aware so an
 * IPv6 literal is not torn apart on its own colons. Handles `[ipv6]:port`, bare
 * `[ipv6]`, `host:port` and bare `host`; a bare IPv6 literal (multiple colons,
 * no brackets) is kept whole as the host.
 */
function splitHostPort(entry: string): { host: string; port?: string } {
    if (entry.startsWith('[')) {
        const close = entry.indexOf(']');
        if (close !== -1) {
            const host = entry.slice(1, close);
            const rest = entry.slice(close + 1);
            return rest.startsWith(':')
                ? { host, port: rest.slice(1) }
                : { host };
        }
    }
    const colon = entry.indexOf(':');
    // Exactly one colon is `host:port`; more than one (and no brackets) is a
    // bare IPv6 literal, which stays whole.
    if (colon !== -1 && colon === entry.lastIndexOf(':')) {
        return { host: entry.slice(0, colon), port: entry.slice(colon + 1) };
    }
    return { host: entry };
}

export function proxyAppliesToUrl(proxy: ResolvedProxy, url: URL): boolean {
    // `url.hostname` keeps the brackets around an IPv6 literal (`[::1]`); strip
    // them so an entry like `[2001:db8::1]:8080` compares host-to-host.
    const host = url.hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '')
        .toLowerCase();
    const port =
        url.port || (url.protocol === 'https:' ? '443' : '80');

    for (const raw of proxy.bypass) {
        const entry = raw.trim().toLowerCase();
        if (!entry) continue;
        if (entry === '*') return false;

        const { host: pattern, port: patternPort } = splitHostPort(entry);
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
