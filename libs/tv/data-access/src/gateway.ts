import type { Source } from '@iptvnator/tv/util';

export type ProviderRoute = 'xtream' | 'stalker' | 'parse';

/**
 * How provider requests leave the TV: a configured home server, a provider
 * service built into the device, or the app itself. Every gateway returns the
 * same values for the same provider response.
 */
export interface ProviderGateway {
    request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint?: string
    ): Promise<unknown>;
    /** Drops cached registrations; the next request starts afresh. */
    clear(): void;
    /**
     * Throws {@link ProviderUnavailableError} for a route this gateway can
     * never carry, before a provider skips requests it has cached.
     */
    assertCarries?(route: ProviderRoute): void;
}

/** Client deadlines: the gateway's provider budget plus transfer slack. */
export const PROVIDER_CLIENT_TIMEOUT_MS = {
    portal: 35_000,
    playlist: 310_000,
} as const;

export class ProviderRequestError extends Error {
    constructor(
        readonly status: number,
        readonly upstream = false,
        readonly missingTarget = false,
        /** The gateway refused this client's token; no provider answered. */
        readonly tokenRejected = false
    ) {
        super('Provider request failed. Check the source and backend.');
    }
}

/** The selected gateway cannot carry this request. The message is shown to the user. */
export class ProviderUnavailableError extends Error {
    /** `retryable` is false when only a settings change can help. */
    constructor(
        message: string,
        readonly retryable = true
    ) {
        super(message);
    }
}
