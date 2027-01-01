import type {
    RequestProxyMode,
    ResolvedProxy,
} from '@iptvnator/shared/interfaces';
import { createProxyAgentFactory, proxyAppliesToUrl } from './proxy-agent';
import type {
    ValidatedAxiosRequestConfig,
    ValidatedRequestAgentFactory,
} from './validated-axios';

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
 * handling. `blocked` (an unreadable `proxy.json`) fails every request that does
 * not name its own proxy. The main process installs this alongside the manual
 * resolver.
 */
let proxyModeProvider: (() => RequestProxyMode) | undefined;

export function setProxyModeProvider(
    provider: (() => RequestProxyMode) | undefined
): void {
    proxyModeProvider = provider;
}

/** Whether the manual proxy carries `rawUrl`; a bad URL is left for validation. */
export function proxyCoversUrl(proxy: ResolvedProxy, rawUrl: string): boolean {
    // Only a bad URL counts as not covered: any other failure must not turn
    // into a direct connection.
    return URL.canParse(rawUrl) && proxyAppliesToUrl(proxy, new URL(rawUrl));
}

/**
 * Choose the proxy for a request. An `overrideProxy` is one explicit selection
 * that ignores the ambient resolver and mode provider; otherwise an explicit
 * `manualProxy` wins and the main process's resolver supplies the rest. `off`
 * mode forces direct even on the unpinned path, so no environment proxy is ever
 * used (issue #153, point 6); `system` and an absent provider keep axios'
 * environment-proxy handling. One factory is reused across hops, but each
 * create call still makes its own agent, so no socket is shared between hops.
 */
export function selectProxyForRequest(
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
    const mode = overriding ? overrideProxy : proxyModeProvider?.();
    if (mode === 'blocked') {
        throw new Error(
            'Saved proxy settings could not be read. Open Settings > Proxy and save them again.'
        );
    }
    const effectiveProxy = overriding
        ? typeof overrideProxy === 'object'
            ? overrideProxy
            : undefined
        : (manualProxy ?? manualProxyResolver?.() ?? undefined);
    const offMode = !effectiveProxy && mode === 'off';
    const proxyFactory = effectiveProxy
        ? createProxyAgentFactory(
              effectiveProxy,
              timeout,
              agentFactory?.trustedInsecureTlsHosts,
              agentFactory?.targetCa
          )
        : undefined;
    return { effectiveProxy, offMode, proxyFactory };
}
