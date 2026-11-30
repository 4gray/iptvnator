import {
    buildStalkerGatewayRequest,
    buildXtreamGatewayRequest,
    PROVIDER_REQUEST_TIMEOUT_MS,
    providerGatewayFailure,
    providerQueryValue,
    stalkerGatewayReply,
    XTREAM_CLIENT_USER_AGENT,
    xtreamGatewayReply,
    type ProviderGatewayFailure,
    type ProviderQuery,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { createUrlPlaylistImportStream } from '@iptvnator/shared/m3u-utils/url-playlist';
import { Cancellation } from './cancellation';
import { readProviderBody } from './json-relay';
import { relayPlaylist } from './playlist-relay';
import { UpstreamError, UpstreamFetch, UpstreamOpen } from './upstream';

export interface RouteContext {
    readonly query: ProviderQuery;
    /** The registered provider URL. */
    readonly target: string;
    readonly cancel: Cancellation;
    readonly fetch: UpstreamFetch;
    readonly open: UpstreamOpen;
    readonly maxBytes: number;
    readonly guid: () => string;
    readonly now: () => Date;
}

export interface RouteReply {
    readonly status: number;
    readonly body: unknown;
}

/** A JSON reply whose text is produced while the provider body arrives. */
export interface StreamedRouteReply {
    readonly status: number;
    readonly prefix: string;
    /** Ends with `end`, or with one `error` event and no `end`. */
    readonly payload: NodeJS.ReadableStream;
    readonly suffix: string;
}

export type ProviderRoute = (
    context: RouteContext
) => Promise<RouteReply | StreamedRouteReply>;

function failure(error: unknown): ProviderGatewayFailure {
    if (error instanceof UpstreamError)
        return providerGatewayFailure(error.status, error.message, error.code);
    return providerGatewayFailure(502, 'Bad Gateway');
}

/** Axios semantics: JSON when the body parses, otherwise the text itself. */
function parseBody(body: Buffer): unknown {
    const text = body.toString('utf8');
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        return text;
    }
}

function withParams(url: string, params: Record<string, string> = {}) {
    const next = new URL(url);
    Object.keys(params).forEach((key) =>
        next.searchParams.append(key, params[key])
    );
    return next.href;
}

/** Provider pages and messages that are not JSON lists stay small. */
export const MAX_PROVIDER_TEXT_BYTES = 4 * 1024 * 1024;

/**
 * A playlist's document is about three times the playlist, and the TV parses
 * it whole: the playlist keeps the earlier 64 MiB cap, and the document the
 * route sends is held to the cap of relayed JSON lists.
 */
export const MAX_PLAYLIST_BYTES = 64 * 1024 * 1024;

/**
 * The provider body, with a JSON object or array relayed as it arrives.
 * Its own cancellation also stops the download when the route gives up.
 */
async function providerBody(
    context: RouteContext,
    url: string,
    request: { headers?: Record<string, string>; timeoutMs: number }
) {
    const download = new Cancellation();
    context.cancel.on(() => download.cancel());
    try {
        const response = await context.open(url, {
            headers: request.headers,
            timeoutMs: request.timeoutMs,
            maxBytes: context.maxBytes,
            cancel: download,
        });
        return {
            body: await readProviderBody(
                response.body,
                MAX_PROVIDER_TEXT_BYTES
            ),
            finalUrl: response.finalUrl,
        };
    } catch (error) {
        download.cancel();
        throw error;
    }
}

/** `payload` is the reply's last key: the provider JSON takes the place of `null`. */
function relayed(
    around: { readonly payload: unknown },
    payload: NodeJS.ReadableStream
): StreamedRouteReply {
    const text = JSON.stringify(around);
    return {
        status: 200,
        prefix: text.slice(0, -'null}'.length),
        payload,
        suffix: '}',
    };
}

/**
 * Provider failures answer HTTP 200 with the failure body, as the web backend
 * does. JSON objects and arrays are relayed into `payload` byte for byte
 * instead of parsed and serialized again: catalog lists reach tens of
 * megabytes, and holding one parsed exhausted the TV's memory. The reply
 * parses to the same value; only a body that starts like JSON but is not
 * valid JSON now fails on the TV instead of arriving as text.
 */
export const xtreamRoute: ProviderRoute = async (context) => {
    try {
        const request = buildXtreamGatewayRequest(
            context.target,
            context.query
        );
        const { body } = await providerBody(
            context,
            withParams(request.url, request.params),
            {
                ...request,
                // Node sends no User-Agent, and some panels challenge generic clients.
                headers: request.headers ?? {
                    'User-Agent': XTREAM_CLIENT_USER_AGENT,
                },
            }
        );
        return body.json
            ? relayed(xtreamGatewayReply(context.query, null), body.stream)
            : {
                  status: 200,
                  body: xtreamGatewayReply(context.query, parseBody(body.body)),
              };
    } catch (error) {
        return { status: 200, body: failure(error) };
    }
};

/**
 * Relayed like Xtream: a weekly guide for every channel reaches tens of
 * megabytes. Endpoint discovery probes are parsed whole, as in the web
 * backend, which drops a portal-page marker the portal sends itself; the TV
 * reads no marker from any other answer.
 */
export const stalkerRoute: ProviderRoute = async (context) => {
    try {
        const request = buildStalkerGatewayRequest(
            context.target,
            context.query
        );
        if (!request.countsTowardsGuard) {
            const response = await context.fetch(request.url, {
                headers: request.headers,
                timeoutMs: request.timeoutMs,
                maxBytes: Math.min(context.maxBytes, MAX_PROVIDER_TEXT_BYTES),
                cancel: context.cancel,
            });
            return {
                status: 200,
                body: stalkerGatewayReply(
                    context.query,
                    parseBody(response.body),
                    response.finalUrl
                ),
            };
        }
        const { body, finalUrl } = await providerBody(
            context,
            request.url,
            request
        );
        return body.json
            ? relayed(stalkerGatewayReply(context.query, null), body.stream)
            : {
                  status: 200,
                  body: stalkerGatewayReply(
                      context.query,
                      parseBody(body.body),
                      finalUrl
                  ),
              };
    } catch (error) {
        return { status: 200, body: failure(error) };
    }
};

/**
 * Playlist failures keep their HTTP status, as the web backend's parse route
 * does. The playlist document is converted while the playlist arrives:
 * converting a whole large playlist at once exhausted the TV's memory. The
 * reply parses to the web backend's document; once the header has arrived
 * and the reply started, a provider failure can only end it early.
 */
export const parseRoute: ProviderRoute = async (context) => {
    const userAgent = providerQueryValue(context.query, 'userAgent');
    // Also stops the download once the body turns out not to be a playlist.
    const download = new Cancellation();
    context.cancel.on(() => download.cancel());
    try {
        const response = await context.open(context.target, {
            headers: userAgent ? { 'User-Agent': userAgent } : undefined,
            timeoutMs:
                providerQueryValue(context.query, 'background') === '1'
                    ? PROVIDER_REQUEST_TIMEOUT_MS.backgroundPlaylist
                    : PROVIDER_REQUEST_TIMEOUT_MS.playlist,
            maxBytes: Math.min(context.maxBytes, MAX_PLAYLIST_BYTES),
            cancel: download,
        });
        const relay = await relayPlaylist(
            response.body,
            createUrlPlaylistImportStream({
                url: context.target,
                guid: context.guid,
                now: context.now,
                ...(userAgent ? { userAgent } : {}),
            }),
            context.maxBytes
        );
        return { status: 200, ...relay, suffix: '' };
    } catch (error) {
        download.cancel();
        const body = failure(error);
        return { status: body.status, body };
    }
};
