import { resolveExternalStreamUserAgent } from '../services/mag-user-agent-retry';
import { getStalkerPlaybackContextHeaders } from '../services/stalker-playback-context.service';

export interface EffectiveExternalPlaybackRequest {
    mergedHeaders: Record<string, string>;
    effectiveOrigin?: string;
    effectiveReferer?: string;
    effectiveUserAgent?: string;
    headerFields: string[];
}

export function buildHttpHeaderFields(
    origin?: string,
    headers?: Record<string, string>
): string[] {
    const fields: string[] = [];
    const normalizedHeaders = headers ?? {};

    if (
        origin &&
        normalizedHeaders['Origin'] === undefined &&
        normalizedHeaders['origin'] === undefined
    ) {
        fields.push(`Origin: ${origin}`);
    }

    Object.entries(normalizedHeaders).forEach(([name, value]) => {
        if (!name || value === undefined || value === null) return;
        const trimmedValue = String(value).trim();
        if (!trimmedValue) return;
        fields.push(`${name}: ${trimmedValue}`);
    });

    return fields;
}

export function isStalkerDirectStreamProfile(
    headers: Record<string, string>
): boolean {
    const icyMetaData = headers['Icy-MetaData'] ?? headers['icy-metadata'];
    const userAgent = headers['User-Agent'] ?? headers['user-agent'];

    return (
        String(icyMetaData).trim() === '1' &&
        String(userAgent).trim().toLowerCase() === 'ksplayer'
    );
}

export function resolveEffectiveExternalPlaybackRequest(options: {
    url: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
    headers?: Record<string, string>;
}): EffectiveExternalPlaybackRequest {
    const fallbackHeaders = getStalkerPlaybackContextHeaders(options.url) ?? {};
    const mergedHeaders = isStalkerDirectStreamProfile(fallbackHeaders)
        ? fallbackHeaders
        : {
              ...fallbackHeaders,
              ...(options.headers ?? {}),
          };
    const effectiveOrigin =
        options.origin ??
        mergedHeaders['Origin'] ??
        mergedHeaders['origin'] ??
        undefined;
    const effectiveReferer =
        options.referer ??
        mergedHeaders['Referer'] ??
        mergedHeaders['referer'] ??
        undefined;
    const effectiveUserAgent =
        options.userAgent ??
        mergedHeaders['User-Agent'] ??
        mergedHeaders['user-agent'] ??
        undefined;

    return {
        mergedHeaders,
        effectiveOrigin,
        effectiveReferer,
        effectiveUserAgent,
        headerFields: buildHttpHeaderFields(effectiveOrigin, mergedHeaders),
    };
}

type ExternalPlaybackRequestHeaders = {
    url: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
    headers?: Record<string, string>;
};

/**
 * Picks the stream UA before a player session begins, so no Stop can
 * interleave with the probe; see resolveExternalStreamUserAgent.
 */
export async function adaptExternalStreamUserAgent<
    T extends ExternalPlaybackRequestHeaders,
>(request: T): Promise<T> {
    const { effectiveUserAgent, mergedHeaders } =
        resolveEffectiveExternalPlaybackRequest(request);
    const userAgent = await resolveExternalStreamUserAgent(
        request.url,
        effectiveUserAgent,
        mergedHeaders
    );
    if (!userAgent || userAgent === effectiveUserAgent) {
        return request;
    }
    // Overrides both the explicit UA and the Stalker context header.
    const headers = Object.fromEntries(
        Object.entries(request.headers ?? {}).filter(
            ([name]) => name.toLowerCase() !== 'user-agent'
        )
    );
    return {
        ...request,
        userAgent,
        headers: { ...headers, 'User-Agent': userAgent },
    };
}

let launchOrder: Promise<unknown> = Promise.resolve();

/**
 * Probes run concurrently, but players must start in the order the user chose
 * channels: the launch queues only see a request once it is handed over, so a
 * slow probe for an earlier channel would otherwise make it the newest launch
 * and replace the later one. Call synchronously when the request arrives.
 */
export function inSelectionOrder<T>(work: Promise<T>): Promise<T> {
    const ordered = launchOrder.then(() => work);
    // Never rejects, so a failed request cannot block the ones after it.
    launchOrder = ordered.catch(() => undefined);
    return ordered;
}
