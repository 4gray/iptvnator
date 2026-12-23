import axios, {
    AxiosRequestConfig,
    AxiosResponse,
    RawAxiosRequestHeaders,
} from 'axios';
import { Readable } from 'node:stream';
import type { LookupAddress } from 'node:dns';
import { Agent as HttpAgent, type ClientRequest } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { isIP, LookupFunction, SocketAddress } from 'node:net';
import { observeAgentSocketConnections } from '@iptvnator/shared/host-health';
import type { ResolvedProxy } from '@iptvnator/shared/interfaces';
import {
    RemoteUrlPolicy,
    UnsafeUrlError,
    validateRemoteUrl,
} from '../events/url-safety';
import { createProxyAgentFactory, proxyAppliesToUrl } from './proxy-agent';
import { forceNativeDirectAgent, environmentProxiesUrl } from './validated-direct-agent';

/**
 * How the request layer finds the manual proxy when a caller does not pass one
 * (issue #153). The main process installs this at startup so that every
 * main-process axios call site is proxied without each having to thread the
 * config through. Worker threads cannot reach `safeStorage`, so they never
 * install a resolver; they pass `manualProxy` explicitly from `workerData`
 * instead. A caller's explicit `manualProxy` always wins over the resolver.
 */
let manualProxyResolver: (() => ResolvedProxy | null) | undefined;

export function setManualProxyResolver(
    resolver: (() => ResolvedProxy | null) | undefined
): void {
    manualProxyResolver = resolver;
}

/**
 * How the request layer learns the proxy *mode* when no manual proxy is in
 * play (issue #153, point 6). `off` must ignore the `HTTP_PROXY` / `HTTPS_PROXY`
 * environment variables entirely, so direct is forced even on the unpinned
 * path; `system` (and an unknown/absent provider) keep axios' environment-proxy
 * handling. The main process installs this alongside the manual resolver.
 */
let proxyModeProvider: (() => 'off' | 'system' | 'manual') | undefined;

export function setProxyModeProvider(
    provider: (() => 'off' | 'system' | 'manual') | undefined
): void {
    proxyModeProvider = provider;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_HEADERS = new Set([
    'authorization',
    'cookie',
    'proxy-authorization',
]);

export interface ValidatedRequestAgentFactory {
    createHttpAgent?(lookup?: LookupFunction): HttpAgent;
    createHttpsAgent?(lookup?: LookupFunction, url?: URL): HttpsAgent;
    /**
     * Hosts whose invalid TLS certificate the user has trusted. Carried on the
     * factory so that when a manual proxy replaces it for a hop, the proxy
     * agent keeps the same per-host `rejectUnauthorized` and a trusted
     * self-signed portal still connects through the proxy (issue #153, point 3).
     */
    trustedInsecureTlsHosts?: readonly string[];
}

export type ValidatedAxiosRequestConfig = Omit<
    AxiosRequestConfig,
    'httpAgent' | 'httpsAgent'
> & {
    agentFactory?: ValidatedRequestAgentFactory;
    onResponse?: () => void;
    /** Only offer an ETag to the exact validated hop that issued it. */
    ifNoneMatch?: (url: string) => string | undefined;
    /** Replace all request headers on a host change or HTTPS downgrade. */
    headersForUnsafeRedirect?: RawAxiosRequestHeaders;
    /** Read the same verified address, without following a GET redirect. */
    getAfterHead?: (response: AxiosResponse<unknown>, url: URL) => boolean;
    /**
     * Called once a hop's TCP connection is established (or a pooled, already
     * connected socket was handed to it). Lets the host connectivity guard
     * tell a panel that never accepted the connection from one that accepted
     * it and then went silent. Requesting it gives the request its own agent
     * instead of the shared keep-alive `globalAgent`, since the observer is
     * per request and must never be installed on a shared agent. Not honoured
     * while an environment proxy applies to the URL: the socket would be the
     * proxy's, and its handshake proves nothing about the portal.
     */
    onConnect?: () => void;
    /**
     * A manual proxy to carry the request (issue #153). When set and the
     * target host is not in the proxy's bypass list, every hop goes through the
     * proxy: the proxy resolves the hostname (so no local DNS lookup or socket
     * pinning), axios' own environment-proxy handling is turned off, and the
     * connect observer is skipped because the observed socket would be the
     * proxy's, not the portal's. A redirect to a bypassed host, or to a host
     * the proxy does not cover, falls back to the normal direct path for that
     * hop.
     */
    manualProxy?: ResolvedProxy;
    /**
     * Evaluate one specific proxy selection, overriding the ambient manual
     * resolver and mode provider for this request alone (the settings "test"
     * button, issue #153, point 5/6). A {@link ResolvedProxy} routes through
     * that proxy; `'off'` forces direct with the environment proxy ignored;
     * `'system'` follows the environment proxy. Left unset, the ambient
     * resolver and mode provider apply as normal.
     */
    overrideProxy?: ResolvedProxy | 'off' | 'system';
};

/**
 * The response of the hop that ended the redirect chain, plus that hop's
 * address. Callers that care where a request really landed (a portal that
 * redirects every path to its HTML page) read `finalUrl`; the axios
 * `config.url` is per hop and not part of this contract.
 */
export type ValidatedAxiosResponse<T> = AxiosResponse<T> & {
    finalUrl: string;
};

function withConditionalTag(
    config: AxiosRequestConfig,
    url: URL,
    ifNoneMatch: ValidatedAxiosRequestConfig['ifNoneMatch']
): AxiosRequestConfig {
    const tag = ifNoneMatch?.(url.href);
    if (!tag) return config;
    return {
        ...config,
        headers: { ...config.headers, 'If-None-Match': tag },
    };
}

function copyHeadersWithoutSensitiveValues(
    headers: AxiosRequestConfig['headers']
): AxiosRequestConfig['headers'] {
    if (!headers) {
        return headers;
    }

    const source =
        typeof (headers as { toJSON?: () => RawAxiosRequestHeaders }).toJSON ===
        'function'
            ? (
                  headers as {
                      toJSON: () => RawAxiosRequestHeaders;
                  }
              ).toJSON()
            : headers;
    const sanitized: RawAxiosRequestHeaders = {};

    for (const [name, value] of Object.entries(source)) {
        if (!SENSITIVE_HEADERS.has(name.toLowerCase())) {
            sanitized[name] = value;
        }
    }

    return sanitized;
}

function createPinnedLookup(addresses: readonly string[]): LookupFunction {
    const records: LookupAddress[] = addresses.map((address) => ({
        address,
        family: isIP(address),
    }));

    // Match dns.lookup's timing so a connect error cannot race TLS setup.
    return (_hostname, options, callback) =>
        queueMicrotask(() => {
            const requestedFamily = options.family;
            const eligibleRecords = requestedFamily
                ? records.filter((record) => record.family === requestedFamily)
                : records;

            if (eligibleRecords.length === 0) {
                const error = new Error(
                    'Validated URL has no connectable address'
                ) as NodeJS.ErrnoException;
                error.code = 'ENOTFOUND';
                callback(error, []);
                return;
            }

            if (options.all) {
                callback(null, eligibleRecords);
                return;
            }

            const selected = eligibleRecords[0];
            callback(null, selected.address, selected.family);
        });
}

function canonicalAddress(address: string): string {
    return isIP(address) === 6
        ? new SocketAddress({ address, family: 'ipv6' }).address
        : address;
}

function pinRequestToValidatedAddresses(
    config: ValidatedAxiosRequestConfig,
    url: URL,
    addresses: readonly string[] | undefined
): AxiosRequestConfig {
    const { agentFactory, ...axiosConfig } = config;
    if (!addresses) {
        if (url.protocol === 'https:' && agentFactory?.createHttpsAgent) {
            return {
                ...axiosConfig,
                httpsAgent: agentFactory.createHttpsAgent(undefined, url),
            };
        }
        if (url.protocol === 'http:' && agentFactory?.createHttpAgent) {
            return {
                ...axiosConfig,
                httpAgent: agentFactory.createHttpAgent(),
            };
        }
        return axiosConfig;
    }

    const lookup = createPinnedLookup(addresses);
    if (url.protocol === 'https:') {
        return {
            ...axiosConfig,
            httpsAgent:
                agentFactory?.createHttpsAgent?.(lookup, url) ??
                new HttpsAgent({ lookup }),
            proxy: false,
        };
    }

    return {
        ...axiosConfig,
        httpAgent:
            agentFactory?.createHttpAgent?.(lookup) ??
            new HttpAgent({ lookup }),
        proxy: false,
    };
}


function observeHopConnections(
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


function getRedirectValidationPolicy(
    currentUrl: string,
    initialOrigin: string | undefined,
    policy: RemoteUrlPolicy
): RemoteUrlPolicy {
    if (
        !initialOrigin ||
        !policy.allowPrivateNetworks ||
        policy.allowPrivateNetworkRedirects !== false
    ) {
        return policy;
    }

    const parsedUrl = new URL(currentUrl);
    if (parsedUrl.origin === initialOrigin) {
        return {
            ...policy,
            pinAllowedPrivateNetworkHosts: false,
        };
    }

    return {
        ...policy,
        allowPrivateNetworks: false,
    };
}

/** Whether the manual proxy carries `rawUrl`; a bad URL is left for validation. */
function proxyCoversUrl(proxy: ResolvedProxy, rawUrl: string): boolean {
    try {
        return proxyAppliesToUrl(proxy, new URL(rawUrl));
    } catch {
        return false;
    }
}

/** The pinned address a HEAD actually connected to, or throws if unverifiable. */
function headAddress(
    response: AxiosResponse<unknown>,
    addresses: readonly string[] | undefined
): string {
    const remote = (response.request as ClientRequest | undefined)?.socket
        ?.remoteAddress;
    const peer = remote && canonicalAddress(remote);
    const address = remote
        ? addresses?.find((candidate) => canonicalAddress(candidate) === peer)
        : addresses?.length === 1
          ? addresses[0]
          : undefined;
    if (!address) {
        throw new UnsafeUrlError('Could not verify the HEAD address', 502);
    }
    return address;
}

/**
 * Runs an Axios request while validating the initial URL and every redirect.
 * Redirects are followed manually so each target passes through the same
 * private-network and protocol policy.
 */
/**
 * Choose the proxy for a request. An `overrideProxy` is one explicit selection
 * that ignores the ambient resolver and mode provider; otherwise an explicit
 * `manualProxy` wins and the main process's resolver supplies the rest. `off`
 * mode forces direct even on the unpinned path, so no environment proxy is ever
 * used (issue #153, point 6); `system` and an absent provider keep axios'
 * environment-proxy handling. One factory is reused across hops, but each
 * create call still makes its own agent, so no socket is shared between hops.
 */
function selectProxyForRequest(
    overrideProxy: ValidatedAxiosRequestConfig['overrideProxy'],
    manualProxy: ValidatedAxiosRequestConfig['manualProxy'],
    timeout: number | undefined,
    agentFactory: ValidatedRequestAgentFactory | undefined
): {
    effectiveProxy: ResolvedProxy | undefined;
    offMode: boolean;
    proxyFactory: ReturnType<typeof createProxyAgentFactory> | undefined;
} {
    const overriding = overrideProxy !== undefined;
    const effectiveProxy = overriding
        ? typeof overrideProxy === 'object'
            ? overrideProxy
            : undefined
        : (manualProxy ?? manualProxyResolver?.() ?? undefined);
    const offMode = overriding
        ? overrideProxy === 'off'
        : !effectiveProxy && proxyModeProvider?.() === 'off';
    const proxyFactory = effectiveProxy
        ? createProxyAgentFactory(
              effectiveProxy,
              timeout,
              agentFactory?.trustedInsecureTlsHosts
          )
        : undefined;
    return { effectiveProxy, offMode, proxyFactory };
}

/**
 * Build the axios config for one hop: pick the addresses to pin to, then decide
 * the agent and proxy handling.
 *
 * Through the proxy axios' own environment-proxy handling is turned off (the
 * agent is the proxy) and the connect observer is skipped: the observed socket
 * is the proxy's, not the portal's. A direct hop sets `proxy: false` *before*
 * the observer so the socket is still observed (it is the portal's) while the
 * environment proxy is ignored; pinned hops already carry `proxy: false`.
 * Direct is forced in off mode and whenever a manual proxy is configured: a hop
 * reaching this branch with `effectiveProxy` set is a bypassed host, which must
 * connect directly rather than fall through to a HTTP(S)_PROXY environment
 * variable (issue #153, point 6). System mode with no manual proxy keeps axios'
 * environment-proxy handling. `proxy: false` turns off only axios' env-proxy
 * handling; an unpinned forced-direct hop with no agent would still take Node's
 * native environment proxy via the global agent under `--use-env-proxy`, so it
 * is also given an explicit native agent (issue #153, point 6 — P2-A).
 */
function buildHopConfig(input: {
    requestConfig: ValidatedAxiosRequestConfig;
    validatedUrl: URL;
    targetAddresses: readonly string[] | undefined;
    isInitialRequest: boolean;
    initialOrigin: string | undefined;
    initialAddresses: readonly string[] | undefined;
    policy: RemoteUrlPolicy;
    proxied: boolean;
    proxyFactory: ReturnType<typeof createProxyAgentFactory> | undefined;
    offMode: boolean;
    effectiveProxy: ResolvedProxy | undefined;
    onConnect: (() => void) | undefined;
}): {
    addresses: readonly string[] | undefined;
    pinnedConfig: AxiosRequestConfig;
} {
    const {
        requestConfig,
        validatedUrl,
        targetAddresses,
        isInitialRequest,
        initialOrigin,
        initialAddresses,
        policy,
        proxied,
        proxyFactory,
        offMode,
        effectiveProxy,
        onConnect,
    } = input;
    const addresses =
        !isInitialRequest &&
        policy.allowPrivateNetworks &&
        policy.allowPrivateNetworkRedirects === false &&
        validatedUrl.origin === initialOrigin
            ? initialAddresses
            : targetAddresses;
    const hopConfig =
        proxied && proxyFactory
            ? { ...requestConfig, agentFactory: proxyFactory }
            : requestConfig;
    const pinnedHop = pinRequestToValidatedAddresses(
        hopConfig,
        validatedUrl,
        addresses
    );
    const forceDirect = offMode || Boolean(effectiveProxy);
    const directHop = forceDirect
        ? forceNativeDirectAgent(
              { ...pinnedHop, proxy: false as const },
              validatedUrl
          )
        : pinnedHop;
    const pinnedConfig = proxied
        ? { ...pinnedHop, proxy: false as const }
        : observeHopConnections(directHop, validatedUrl, onConnect);
    return { addresses, pinnedConfig };
}

export async function requestWithValidatedRedirects<T = unknown>(
    rawUrl: string,
    {
        onResponse,
        onConnect,
        headersForUnsafeRedirect,
        ifNoneMatch,
        getAfterHead,
        manualProxy,
        overrideProxy,
        ...config
    }: ValidatedAxiosRequestConfig = {},
    policy: RemoteUrlPolicy = {},
    maxRedirects = 5
): Promise<ValidatedAxiosResponse<T>> {
    const originalValidateStatus =
        config.validateStatus ??
        ((status: number) => status >= 200 && status < 300);
    let currentUrl = rawUrl;
    let requestConfig = { ...config };
    let initialOrigin: string | undefined;
    let initialAddresses: readonly string[] | undefined;
    const { effectiveProxy, offMode, proxyFactory } = selectProxyForRequest(
        overrideProxy,
        manualProxy,
        config.timeout,
        config.agentFactory
    );

    for (let redirectCount = 0; ; redirectCount += 1) {
        // Decide per hop: a redirect may land on a bypassed host, or on one the
        // proxy does not cover, which then takes the normal direct path. A bad
        // URL here is left for validateRemoteUrl to reject with its own error.
        const proxied = effectiveProxy
            ? proxyCoversUrl(effectiveProxy, currentUrl)
            : false;
        const hopPolicy = getRedirectValidationPolicy(
            currentUrl,
            initialOrigin,
            policy
        );
        const validatedTarget = await validateRemoteUrl(
            currentUrl,
            proxied ? { ...hopPolicy, resolveThroughProxy: true } : hopPolicy
        );
        const validatedUrl = validatedTarget.url;
        const isInitialRequest = !initialOrigin;
        if (isInitialRequest) {
            initialOrigin = validatedUrl.origin;
            initialAddresses = validatedTarget.addresses;
        }
        const { addresses, pinnedConfig } = buildHopConfig({
            requestConfig,
            validatedUrl,
            targetAddresses: validatedTarget.addresses,
            isInitialRequest,
            initialOrigin,
            initialAddresses,
            policy,
            proxied,
            proxyFactory,
            offMode,
            effectiveProxy,
            onConnect,
        });
        const response = await axios<T>({
            ...withConditionalTag(pinnedConfig, validatedUrl, ifNoneMatch),
            maxRedirects: 0,
            url: validatedUrl.toString(),
            validateStatus: (status) =>
                REDIRECT_STATUSES.has(status) || originalValidateStatus(status),
        });

        onResponse?.();
        if (!REDIRECT_STATUSES.has(response.status)) {
            if (
                requestConfig.method?.toUpperCase() === 'HEAD' &&
                getAfterHead?.(response, validatedUrl)
            ) {
                // Through the proxy the socket is the proxy's and the request
                // is not pinned, so there is no local address to re-pin the
                // GET to; it reuses the same proxy agent instead.
                const getConfig = proxied
                    ? { ...pinnedConfig }
                    : pinRequestToValidatedAddresses(
                          requestConfig,
                          validatedUrl,
                          [headAddress(response, addresses)]
                      );
                const result = await axios<T>({
                    ...getConfig,
                    method: 'GET',
                    data: undefined,
                    maxRedirects: 0,
                    url: validatedUrl.href,
                    validateStatus: (status) => status >= 200 && status < 300,
                });
                onResponse?.();
                return Object.assign(result, { finalUrl: validatedUrl.href });
            }
            return Object.assign(response, { finalUrl: validatedUrl.href });
        }

        // No consumer owns intermediate bodies, including redirects rejected below.
        if (response.data instanceof Readable) response.data.destroy();

        const location = response.headers?.location;
        if (!location) {
            throw new UnsafeUrlError(
                'Redirect response did not include a location',
                502
            );
        }
        if (redirectCount >= maxRedirects) {
            throw new UnsafeUrlError('Too many redirects', 502);
        }

        const nextUrl = new URL(location, validatedUrl);
        const method = requestConfig.method?.toUpperCase();
        const shouldRewriteToGet =
            (response.status === 303 && method !== 'HEAD') ||
            ((response.status === 301 || response.status === 302) &&
                method === 'POST');
        if (shouldRewriteToGet) {
            requestConfig = {
                ...requestConfig,
                data: undefined,
                method: 'GET',
            };
        }
        // Credentials are scoped to the host, not the origin: IPTV portals
        // routinely redirect between schemes and ports of the same host
        // (http -> https upgrades, port moves), and stripping the session
        // cookie/token there breaks the portal outright (#1158). Two hops do
        // lose Authorization/Cookie/basic auth/params: a *different* host
        // (credentials never leak to third parties) and a same-host
        // https -> http downgrade (a session obtained over TLS is never
        // replayed in cleartext).
        const isCredentialUnsafeRedirect =
            nextUrl.hostname !== validatedUrl.hostname ||
            (validatedUrl.protocol === 'https:' &&
                nextUrl.protocol === 'http:');
        if (isCredentialUnsafeRedirect) {
            if (requestConfig.data !== undefined) {
                throw new UnsafeUrlError(
                    'Redirects that change the host or downgrade to HTTP cannot replay request bodies',
                    502
                );
            }
            requestConfig = {
                ...requestConfig,
                auth: undefined,
                headers:
                    headersForUnsafeRedirect ??
                    copyHeadersWithoutSensitiveValues(requestConfig.headers),
                params: undefined,
            };
        }

        currentUrl = nextUrl.toString();
    }
}
