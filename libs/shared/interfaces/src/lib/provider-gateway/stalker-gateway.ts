import { normalizeStalkerPortalPageResponse } from '../stalker-portal-page.util';
import { buildStalkerIdentityRequestContext } from '../stalker-request-identity.util';
import { buildStalkerRequestUrl } from '../stalker-request-url.util';
import {
    PROVIDER_REQUEST_TIMEOUT_MS,
    type ProviderHttpRequest,
} from './provider-gateway.contract';
import {
    providerQueryParams,
    providerQueryValue,
    type ProviderQuery,
} from './provider-query';

/**
 * Gateway control parameters, never part of the portal's query string.
 * `macAddress`, `token` and `serialNumber` are portal credentials: they reach
 * the portal only as the Cookie / Authorization / SN headers the Electron
 * transport sends, because the query string lands in portal and intermediary
 * access logs. `skipConnectionGuard` is a connection-guard flag.
 */
export const STALKER_GATEWAY_CONTROL_KEYS: readonly string[] = [
    'targetId',
    'macAddress',
    'token',
    'serialNumber',
    'skipConnectionGuard',
];

export interface StalkerGatewayRequest extends ProviderHttpRequest {
    readonly action?: string;
    /** false when query.skipConnectionGuard === 'true' (endpoint discovery). */
    readonly countsTowardsGuard: boolean;
}

/**
 * The portal request behind a gateway `/stalker` call, with the identity the
 * Electron transport sends: full STB cookie, MAG User-Agent pair, `sn` only on
 * `get_profile`, `JsHttpRequest` defaulting and the reference `cmd` encoding.
 *
 * Every param is already in `url`, so `params` stays undefined. The one
 * credential allowed in the query is the candidate token of `handshake`, which
 * the portal reads from there and answers without authentication. Without a
 * MAC there is no session cookie at all rather than an empty `mac=`.
 */
export function buildStalkerGatewayRequest(
    registeredUrl: string,
    query: ProviderQuery
): StalkerGatewayRequest {
    const action = providerQueryValue(query, 'action');
    const macAddress = providerQueryValue(query, 'macAddress');
    const token = providerQueryValue(query, 'token');
    const serialNumber = providerQueryValue(query, 'serialNumber');
    const params: Record<string, string | number> = providerQueryParams(
        query,
        STALKER_GATEWAY_CONTROL_KEYS
    );
    if (action === 'handshake' && token) {
        params['token'] = token;
    }

    const identity = buildStalkerIdentityRequestContext({
        macAddress: macAddress ?? '',
        params,
        ...(token ? { token } : {}),
        ...(serialNumber ? { serialNumber } : {}),
    });
    const headers = { ...identity.headers };
    if (!macAddress) {
        delete headers['Cookie'];
    }

    return {
        url: buildStalkerRequestUrl(registeredUrl, identity.requestParams),
        headers,
        // The portal mints a stream URL before it answers `create_link`.
        timeoutMs:
            action === 'create_link'
                ? PROVIDER_REQUEST_TIMEOUT_MS.stalkerCreateLink
                : PROVIDER_REQUEST_TIMEOUT_MS.stalker,
        action,
        // Discovery probes expect most candidates to fail; counting them would
        // let discovery declare a slow-but-alive portal unreachable.
        countsTowardsGuard:
            providerQueryValue(query, 'skipConnectionGuard') !== 'true',
    };
}

/**
 * The `/stalker` success body. An HTML portal page reached through redirects
 * becomes the portal-page marker naming the real installation (`finalUrl` is
 * where the redirects ended), as in the Electron transport.
 */
export function stalkerGatewayReply(
    query: ProviderQuery,
    data: unknown,
    finalUrl?: string
): { readonly action?: string; readonly payload: unknown } {
    return {
        action: providerQueryValue(query, 'action'),
        payload: normalizeStalkerPortalPageResponse(data, finalUrl),
    };
}
