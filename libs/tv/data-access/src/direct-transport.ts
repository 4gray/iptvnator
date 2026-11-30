import {
    buildXtreamGatewayRequest,
    xtreamGatewayReply,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { createUrlPlaylistImport } from '@iptvnator/shared/m3u-utils/url-playlist';
import { httpUrl, type Source } from '@iptvnator/tv/util';
import {
    providerClientTimeout,
    ProviderGateway,
    ProviderRequestError,
    ProviderRoute,
    ProviderUnavailableError,
} from './gateway';

export const STALKER_NEEDS_SERVER =
    'Stalker portals need IPTVnator’s home server on this TV. Add its address in Sources or Settings.';

async function download(
    url: string,
    signal: AbortSignal,
    timeoutMs: number
): Promise<string> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const deadline = new AbortController();
    const cancel = () => deadline.abort();
    signal.addEventListener('abort', cancel);
    const timer = setTimeout(cancel, timeoutMs);
    try {
        const response = await fetch(url, {
            signal: deadline.signal,
            credentials: 'omit',
            cache: 'no-store',
        });
        if (!response.ok) throw new ProviderRequestError(response.status, true);
        return await response.text();
    } catch (error) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (error instanceof ProviderRequestError) throw error;
        // Network, TLS, cross-origin refusal or the deadline.
        const late = deadline.signal.aborted;
        throw new ProviderRequestError(
            late ? 504 : 502,
            true,
            false,
            false,
            late ? 'ETIMEDOUT' : 'NETWORK'
        );
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

function parseBody(text: string): unknown {
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        return text;
    }
}

/**
 * Requests sent by the TV app itself, for platforms whose web runtime reads
 * cross-origin provider responses. Browsers cannot send Stalker's MAG cookie
 * and User-Agent or a source's custom User-Agent, so Stalker needs a server.
 */
export class DirectProviderTransport implements ProviderGateway {
    assertCarries(route: ProviderRoute) {
        // Only a home server can change this, and that reconnects anyway.
        if (route === 'stalker')
            throw new ProviderUnavailableError(STALKER_NEEDS_SERVER, false);
    }
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint = source.endpoint ?? source.url
    ): Promise<unknown> {
        this.assertCarries(route);
        const target = httpUrl(endpoint);
        if (route === 'parse')
            return createUrlPlaylistImport(
                await download(
                    target,
                    signal,
                    providerClientTimeout(route, params)
                ),
                {
                    url: target,
                    guid: () => Math.random().toString(36).slice(2),
                    now: () => new Date(),
                }
            );
        const query: Record<string, string> = {};
        Object.keys(params).forEach((key) => {
            query[key] = String(params[key]);
        });
        const request = buildXtreamGatewayRequest(target, query);
        const url = new URL(request.url);
        const search = request.params ?? {};
        Object.keys(search).forEach((key) =>
            url.searchParams.set(key, search[key])
        );
        const text = await download(
            url.href,
            signal,
            providerClientTimeout(route, params)
        );
        return xtreamGatewayReply(query, parseBody(text)).payload;
    }
    clear() {
        /* Nothing is registered or cached. */
    }
}
