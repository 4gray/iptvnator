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
    if (error instanceof ProviderRequestError) {
        const { status, code } = error;
        if (status === 504 || status === 408 || code === 'ETIMEDOUT')
            return { reason: 'timeout', status, at };
        if (status === 401 || status === 403)
            return { reason: 'refused', status, at };
        if (code && UNREACHABLE_CODES.includes(code))
            return { reason: 'unreachable', status, at };
        if (code === 'INTERRUPTED') return { reason: 'interrupted', at };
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
            // A broken-off reply may come from the provider or a size limit.
            error.code === 'INTERRUPTED'
                ? ''
                : error.upstream
                  ? 'from the provider'
                  : 'from the gateway',
            error.code,
        ]
            .filter(Boolean)
            .join(', ')})`;
    if (error instanceof ProviderUnavailableError) return label;
    if (error instanceof Error)
        return `${label} (${error.name}: ${error.message})`;
    return `${label} (${typeof error})`;
}
