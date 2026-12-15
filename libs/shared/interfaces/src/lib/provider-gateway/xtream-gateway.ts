import {
    normalizeXtreamServerUrl,
    XTREAM_CLIENT_USER_AGENT,
} from '../xtream-portal.utils';
import {
    PROVIDER_REQUEST_TIMEOUT_MS,
    type ProviderHttpRequest,
} from './provider-gateway.contract';
import {
    providerQueryParams,
    providerQueryValue,
    type ProviderQuery,
} from './provider-query';

/** The IPTV player identity Electron sends when a source sets no User-Agent. */
export { XTREAM_CLIENT_USER_AGENT };

/** Gateway control parameters, never forwarded to the Xtream API. */
export const XTREAM_GATEWAY_CONTROL_KEYS: readonly string[] = [
    'targetId',
    'connectionTest',
    'userAgent',
];

/**
 * The Xtream API request behind a gateway `/xtream` call.
 *
 * The registered server URL is normalized to its base (an API endpoint such
 * as `player_api.php` is stripped) and `/player_api.php` is appended without
 * a query or fragment. Every other non-empty query value travels as a
 * separately serialized param, and a `userAgent` override becomes the
 * `User-Agent` header. Throws like `normalizeXtreamServerUrl` for an unusable
 * URL. Normalization never changes the host, so a transport may admit the
 * request against the registered URL first, as the web backend does.
 */
export function buildXtreamGatewayRequest(
    registeredUrl: string,
    query: ProviderQuery
): ProviderHttpRequest {
    const userAgent = singleStringValue(query, 'userAgent');
    return {
        url: appendPathSegment(
            normalizeXtreamServerUrl(registeredUrl),
            'player_api.php'
        ),
        params: providerQueryParams(query, XTREAM_GATEWAY_CONTROL_KEYS),
        headers: userAgent ? { 'User-Agent': userAgent } : undefined,
        timeoutMs: PROVIDER_REQUEST_TIMEOUT_MS.xtream,
    };
}

/** The `/xtream` success body: the requested action and the provider data. */
export function xtreamGatewayReply(
    query: ProviderQuery,
    data: unknown
): { readonly action?: string; readonly payload: unknown } {
    return { action: providerQueryValue(query, 'action'), payload: data };
}

/**
 * A repeated `userAgent` is ignored rather than reduced to its first value, as
 * the route has always done.
 */
function singleStringValue(query: ProviderQuery, key: string): string {
    const value = query[key];
    return typeof value === 'string' ? value.trim() : '';
}

function appendPathSegment(baseUrl: string, segment: string): string {
    const url = new URL(baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${segment}`;
    url.search = '';
    url.hash = '';
    return url.href;
}
