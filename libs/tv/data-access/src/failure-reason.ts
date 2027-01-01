import { XtreamAccountError } from '@iptvnator/portal/xtream/client';
import { failureLabel, type CatalogFailure } from '@iptvnator/tv/util';
import { InvalidCatalogError } from './catalog-cache';
import { DEVICE_SERVICE_UNAVAILABLE } from './device-service';
import { ProviderRequestError, ProviderUnavailableError } from './gateway';

const UNREACHABLE_CODES = [
    'NETWORK',
    'ENOTFOUND',
    'ECONNREFUSED',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EAI_AGAIN',
];

function offline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** A Stalker portal's refusal; its message quotes the portal's own words. */
function stalkerRefusal(error: unknown): string | undefined {
    const value = error as { name?: unknown; kind?: unknown } | undefined;
    return value?.name === 'StalkerPortalError' &&
        typeof value.kind === 'string'
        ? value.kind
        : undefined;
}

/** A gateway refused a list for its size: retrying cannot help, online or not. */
export function exceedsSizeLimit(error: unknown) {
    return (
        error instanceof ProviderRequestError &&
        error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
    );
}

/**
 * Why a provider request failed. `cancelled` tells an abort by the app apart
 * from a client deadline, which also arrives as an `AbortError`.
 */
export function failureOf(
    error: unknown,
    at: number,
    cancelled = false
): CatalogFailure {
    if (offline()) return { reason: 'offline', at };
    if (error instanceof InvalidCatalogError) return { reason: 'invalid', at };
    if (error instanceof XtreamAccountError) return { reason: 'refused', at };
    if (stalkerRefusal(error)) return { reason: 'refused', at };
    if (error instanceof ProviderRequestError) {
        const { status, code } = error;
        if (status === 504 || status === 408 || code === 'ETIMEDOUT')
            return { reason: 'timeout', status, at };
        if (status === 401 || status === 403)
            return { reason: 'refused', status, at };
        if (code && UNREACHABLE_CODES.includes(code))
            return { reason: 'unreachable', status, at };
        if (code === 'INTERRUPTED') return { reason: 'interrupted', at };
        if (code === 'INVALID_REPLY') return { reason: 'invalid', at };
        // Both gateways name their size limit; a provider's own 413 is its error.
        if (code === 'PROVIDER_RESPONSE_TOO_LARGE')
            return { reason: 'too-large', at };
        return { reason: error.upstream ? 'provider' : 'server', status, at };
    }
    if (error instanceof ProviderUnavailableError)
        return {
            reason:
                error.message === DEVICE_SERVICE_UNAVAILABLE
                    ? 'service'
                    : 'unreachable',
            at,
        };
    if ((error as Error | undefined)?.name === 'AbortError' && !cancelled)
        return { reason: 'timeout', at };
    return { reason: 'unreachable', at };
}

/** One line for the log: the reason a viewer sees, then the technical detail. */
export function describeError(error: unknown, cancelled = false): string {
    const label = failureLabel(failureOf(error, 0, cancelled));
    if (error instanceof ProviderRequestError)
        return `${label} (${[
            `HTTP ${error.status}`,
            // Such a reply may come from the provider or anything between.
            error.code === 'INTERRUPTED' || error.code === 'INVALID_REPLY'
                ? ''
                : error.upstream
                  ? 'from the provider'
                  : 'from the gateway',
            error.code,
        ]
            .filter(Boolean)
            .join(', ')})`;
    if (error instanceof ProviderUnavailableError) return label;
    // The portal's own words may name the account or its server.
    const refusal = stalkerRefusal(error);
    if (refusal) return `${label} (StalkerPortalError: ${refusal})`;
    if (error instanceof Error)
        return `${label} (${error.name}: ${error.message})`;
    return `${label} (${typeof error})`;
}
