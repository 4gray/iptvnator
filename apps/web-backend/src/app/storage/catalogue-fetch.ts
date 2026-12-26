import type { HostConnectivityGuard } from '@iptvnator/shared/host-health';
import type {
    SourceDefinition,
    XtreamCatalogueKind,
} from '@iptvnator/shared/interfaces';
import {
    buildXtreamGatewayRequest,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces/provider-gateway';
import {
    admitProviderRequest,
    releaseProviderRequest,
    reportProviderRequestConnected,
    reportProviderRequestFailure,
    reportProviderRequestSuccess,
} from '../host-guard';
import type { WebBackendHttpClient } from '../validated-http-client';
import { StorageRequestError } from './storage-route-errors';

/** Use the app's validated bounded transport and shared host breaker, not raw HTTP. */
export function storedCatalogueFetcher(
    http: WebBackendHttpClient,
    guard: HostConnectivityGuard
) {
    return async (
        source: SourceDefinition,
        kind: XtreamCatalogueKind,
        part: 'titles' | 'categories',
        signal: AbortSignal
    ): Promise<unknown> => {
        signal.throwIfAborted();
        const suffix = kind === 'movie' ? 'vod' : kind;
        const action =
            part === 'titles'
                ? kind === 'series'
                    ? 'get_series'
                    : `get_${suffix}_streams`
                : `get_${suffix}_categories`;
        return fetchStoredXtream(http, guard, source, { action }, signal);
    };
}

export async function fetchStoredXtream(
    http: WebBackendHttpClient,
    guard: HostConnectivityGuard,
    source: SourceDefinition,
    query: Record<string, string>,
    signal: AbortSignal
): Promise<unknown> {
    signal.throwIfAborted();
    const request = buildXtreamGatewayRequest(source.serverUrl!, {
        username: source.username!,
        password: source.password ?? '',
        userAgent: source.userAgent || XTREAM_CLIENT_USER_AGENT,
        ...query,
    });
    const admission = admitProviderRequest(guard, request.url);
    if (!admission.allowed)
        throw new StorageRequestError(
            502,
            'catalogue_unavailable',
            'Server catalogue unavailable.'
        );
    let token = admission.token;
    let connected = false;
    try {
        const result = await http.get(request.url, {
            params: request.params,
            headers: request.headers,
            timeout: request.timeoutMs,
            signal,
            onConnect: () => {
                connected = true;
                reportProviderRequestConnected(guard, token);
            },
        });
        reportProviderRequestSuccess(guard, token);
        token = null;
        signal.throwIfAborted();
        return result.data;
    } catch (error) {
        reportProviderRequestFailure(guard, token, error, {
            countFailures: !signal.aborted,
            requestUrl: request.url,
            connected,
        });
        throw new StorageRequestError(
            502,
            'catalogue_unavailable',
            'Server catalogue unavailable.'
        );
    } finally {
        releaseProviderRequest(guard, token);
    }
}
export type StoredCatalogueFetcher = ReturnType<typeof storedCatalogueFetcher>;
