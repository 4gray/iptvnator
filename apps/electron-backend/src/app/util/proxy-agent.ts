import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { isIP } from 'node:net';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import createDebug from 'debug';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import type { ValidatedRequestAgentFactory } from './validated-axios';
import { shouldRejectUnauthorizedForHost } from './secure-https';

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
 * The proxy agent libraries log their full proxy URL — credentials and all —
 * and, for the HTTP proxy, the raw CONNECT output buffer (which carries the
 * `Proxy-Authorization` header) through the `debug` module whenever `DEBUG`
 * enables their namespaces. Those writes bypass the shared redacting logger
 * (AGENTS.md), so force those namespaces off while leaving every other `DEBUG`
 * namespace untouched. `debug` is a process-wide singleton, so this reaches the
 * instances the libraries have already created.
 */
const CREDENTIAL_BEARING_DEBUG_NAMESPACES = [
    'https-proxy-agent',
    'http-proxy-agent',
    'socks-proxy-agent',
    'agent-base',
];

export function suppressProxyAgentDebug(): void {
    const stillEnabled = createDebug.disable();
    createDebug.enable(
        [
            stillEnabled,
            ...CREDENTIAL_BEARING_DEBUG_NAMESPACES.map((name) => `-${name}`),
        ]
            .filter(Boolean)
            .join(',')
    );
}

suppressProxyAgentDebug();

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
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');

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
/**
 * Wrap a proxy agent so its asynchronous `connect()` — the CONNECT/SOCKS
 * negotiation — cannot hang past `timeoutMs`. With `maxRedirects: 0` the native
 * transport is used, so axios' own socket timeout cannot fire while the agent
 * is still negotiating and no socket is attached yet; a proxy that accepts TCP
 * but never answers CONNECT would otherwise stall the request forever (issue
 * #153). The deadline rejects and destroys the still-pending proxy socket. A
 * zero or missing timeout, or a synchronous `connect()` (already connected), is
 * left untouched.
 */
/**
 * Make a proxy agent carry `rejectUnauthorized` into its *target* TLS
 * handshake. The proxy-agent libraries take the destination TLS options from
 * the per-request `connect(req, opts)` call, not from the agent constructor
 * (the constructor options configure only the socket to the proxy itself), so
 * the per-host decision must be merged in here. This keeps a trusted
 * self-signed portal reachable through a manual proxy exactly as on the direct
 * path (issue #153, point 3); for any untrusted host `rejectUnauthorized`
 * stays `true`, so the proxy never weakens certificate validation. Composed
 * inside {@link withConnectDeadline}, whose wrapper forwards `connect`'s
 * arguments unchanged.
 */
export function applyTargetTlsTrust<T>(
    agent: T,
    rejectUnauthorized: boolean,
    targetCa?: readonly string[]
): T {
    const target = agent as unknown as {
        connect: (req: unknown, opts: Record<string, unknown>) => unknown;
    };
    const negotiate = target.connect.bind(target);
    target.connect = (req: unknown, opts: Record<string, unknown>): unknown =>
        negotiate(req, {
            ...opts,
            rejectUnauthorized,
            ...(targetCa ? { ca: [...targetCa] } : {}),
        });
    return agent;
}

export function withConnectDeadline<T>(
    agent: T,
    timeoutMs?: number,
    onDeadline?: () => void
): T {
    if (!timeoutMs || timeoutMs <= 0) return agent;
    const target = agent as unknown as {
        connect: (...args: unknown[]) => unknown;
    };
    const negotiate = target.connect.bind(target);
    target.connect = (...args: unknown[]): unknown => {
        const pending = negotiate(...args);
        if (!(pending instanceof Promise)) return pending;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                // Tear the socket down now: a proxy that accepts TCP but never
                // answers CONNECT leaves `pending` unsettled forever, so the
                // settle-time cleanup below would never run (issue #153).
                onDeadline?.();
                reject(
                    new Error(
                        `Proxy did not complete CONNECT within ${timeoutMs} ms`
                    )
                );
            }, timeoutMs);
            (timer as unknown as { unref?: () => void }).unref?.();
        });
        return Promise.race([pending, deadline]).then(
            (socket) => {
                clearTimeout(timer);
                return socket;
            },
            (error) => {
                clearTimeout(timer);
                // Secondary cleanup for a socket that does eventually settle:
                // destroy whatever the agent produces rather than leak it.
                void pending.then(
                    (socket) =>
                        (
                            socket as { destroy?: () => void } | undefined
                        )?.destroy?.(),
                    () => undefined
                );
                throw error;
            }
        );
    };
    return agent;
}

export function createProxyAgentFactory(
    proxy: ResolvedProxy,
    negotiationTimeoutMs?: number,
    trustedInsecureTlsHosts: readonly string[] = [],
    targetCa?: readonly string[]
): ValidatedRequestAgentFactory {
    const proxyUrl = proxyUrlWithCredentials(proxy);

    // Guard the CONNECT/SOCKS negotiation with the deadline, aborting the proxy
    // socket the moment it fires. For an HTTP(S) proxy the abort reaches the
    // socket through its `signal` option; SocksClient enforces its own
    // `timeout` and tears its socket down, so no signal is needed there.
    const guard = <T>(agent: T, controller?: AbortController): T =>
        withConnectDeadline(
            agent,
            negotiationTimeoutMs,
            controller ? () => controller.abort() : undefined
        );

    // Only the HTTPS path does a target TLS handshake worth guarding: a plain
    // HTTP hop never upgrades to TLS, so the per-host decision is applied only
    // where `url` arrives (issue #153, point 3).
    const withTargetTls = <T>(agent: T, url: URL | undefined): T =>
        applyTargetTlsTrust(
            agent,
            shouldRejectUnauthorizedForHost(url, trustedInsecureTlsHosts),
            targetCa
        );

    if (isSocks(proxy)) {
        const socksOptions = negotiationTimeoutMs
            ? { timeout: negotiationTimeoutMs }
            : undefined;
        return {
            trustedInsecureTlsHosts,
            createHttpAgent: () =>
                guard(
                    new SocksProxyAgent(proxyUrl, socksOptions)
                ) as unknown as HttpAgent,
            createHttpsAgent: (_lookup, url) =>
                guard(
                    withTargetTls(
                        new SocksProxyAgent(proxyUrl, socksOptions),
                        url
                    )
                ) as unknown as HttpsAgent,
        };
    }

    // Unlike HttpsProxyAgent, HttpProxyAgent sends no SNI to an https:// proxy.
    const { hostname, protocol } = new URL(proxy.url);
    const proxySni =
        protocol === 'https:' && !isIP(hostname.replace(/^\[|\]$/g, ''))
            ? { servername: hostname }
            : {};

    return {
        trustedInsecureTlsHosts,
        createHttpAgent: () => {
            const controller = new AbortController();
            return guard(
                new HttpProxyAgent(proxyUrl, {
                    signal: controller.signal,
                    ...proxySni,
                }),
                controller
            ) as unknown as HttpAgent;
        },
        createHttpsAgent: (_lookup, url) => {
            const controller = new AbortController();
            return guard(
                withTargetTls(
                    new HttpsProxyAgent(proxyUrl, {
                        signal: controller.signal,
                    }),
                    url
                ),
                controller
            ) as unknown as HttpsAgent;
        },
    };
}
