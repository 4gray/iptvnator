import { hostedJsonReply } from './hosted-json-reply';
import type { HostedIngressState } from './hosted-ingress';
import { mountTvSetup } from './tv-setup/pairing-router';
import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import { ProviderTargetRegistry } from './provider-target-registry';
import {
    decodeProviderGzip,
    providerResponseLimitBytes,
    ProviderResponseTooLargeError,
} from './provider-response';
import epgParser from 'epg-parser';
import {
    HostConnectivityGuard,
    HostRequestToken,
} from '@iptvnator/shared/host-health';
import { describeXtreamConnectionFailure } from '@iptvnator/shared/interfaces';
import {
    buildStalkerGatewayRequest,
    buildXtreamGatewayRequest,
    PROVIDER_REQUEST_TIMEOUT_MS,
    PROVIDER_TARGET_NOT_FOUND,
    providerQueryValue,
    stalkerGatewayReply,
    xtreamGatewayReply,
    type ProviderHttpRequest,
    type StalkerGatewayRequest,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { createUrlPlaylistImport } from '@iptvnator/shared/m3u-utils/url-playlist';
import {
    admitProviderRequest,
    observeProviderRequest,
    releaseProviderRequest,
    reportProviderRequestConnected,
    reportProviderRequestFailure,
    reportProviderRequestSuccess,
    resetProviderHost,
} from './host-guard';
import {
    collectProviderErrorCodes,
    logProviderRequestFailure,
    normalizeProviderError,
    ProviderError,
} from './provider-error';

import {
    ValidatedHttpClient,
    WebBackendHttpClient,
} from './validated-http-client';
import { ProviderRequestError } from './provider-request-error';
import {
    ProviderUrlPolicy,
    providerUrlErrorBody,
    resolveHostname,
    validateProviderUrl,
} from './provider-url-policy';
import { mountConfiguredServerStorage } from './storage/mount-server-storage';
import type { ServerStorage } from './storage/server-storage';
import {
    storedCatalogueFetcher,
    fetchStoredXtream,
} from './storage/catalogue-fetch';
import { createLogger } from '@iptvnator/shared/logging';
import type { AudioConversionOptions } from './audio-conversion/audio-conversion-config';
import { mountAudioConversion } from './audio-conversion/audio-conversion-route';

const logger = createLogger('web-backend');
export type { WebBackendHttpClient } from './validated-http-client';

interface PlaylistParseError {
    readonly message: string;
    readonly status: number;
    readonly code?: string;
}

export interface WebBackendAppOptions {
    readonly allowPrivateNetworkTargets?: boolean;
    readonly clientOrigins?: string[];
    readonly guid?: () => string;
    /**
     * Per-host circuit breaker for the proxy routes. One per app, so a test can
     * drive it with a fake clock the same way `now` and `guid` are injected.
     */
    readonly hostGuard?: HostConnectivityGuard;
    readonly httpClient?: WebBackendHttpClient;
    readonly now?: () => Date;
    readonly resolveHostname?: (hostname: string) => Promise<readonly string[]>;
    readonly runtimeBackendUrl?: string;
    /** Optional bearer token for every non-public route. */
    readonly accessToken?: string | null;
    readonly devicePairingEnabled?: boolean;
    readonly hostedIngress?: HostedIngressState;
    readonly cloudflareAccess?: import('./cloudflare-access').CloudflareAccessCheck;
    readonly hostedMode?: 'lan' | 'https' | 'proxy' | 'cloudflare';
    /** Largest accepted playlist document in bytes. */
    readonly maxDocumentBytes?: number;
    readonly maxProviderResponseBytes?: number;
    readonly providerTargets?: ProviderTargetRegistry;
    /** FFmpeg relay that converts a stream's sound; see `/stream/audio`. */
    readonly audioConversion?: AudioConversionOptions;
    /** Server storage; `null` or absent keeps the backend stateless. */
    readonly storage?: ServerStorage | null;
}

function mountBackendInfo(
    app: Express,
    corsMiddleware: ReturnType<typeof cors>,
    runtimeBackendUrl: string
): void {
    app.get('/', (_req, res) => res.send('IPTVnator web backend'));
    app.get('/health', (_req, res) =>
        res.json({ status: 'ok', service: 'iptvnator-web-backend' })
    );

    app.get('/config.js', corsMiddleware, (_req, res) => {
        const config = JSON.stringify({ BACKEND_URL: runtimeBackendUrl });
        res.type('application/javascript').send(
            `window.__IPTVNATOR_CONFIG__ = Object.assign({}, window.__IPTVNATOR_CONFIG__, ${config});\n`
        );
    });
}

function mountConnectivityGuardReset(
    app: Express,
    corsMiddleware: ReturnType<typeof cors>,
    hostGuard: HostConnectivityGuard
): void {
    app.options('/connectivity-guard/reset', corsMiddleware);
    app.post(
        '/connectivity-guard/reset',
        corsMiddleware,
        express.json({ limit: '4kb' }),
        (req, res) => {
            // Takes the raw provider URL rather than a registered targetId:
            // callers reset a host precisely when its address may have changed,
            // which is before any target exists for it. Nothing is fetched
            // here — only the host is read, so there is no SSRF surface — and
            // the URL is never logged, since its query string carries the
            // Xtream credentials.
            const rawUrl =
                req.body &&
                typeof req.body === 'object' &&
                'url' in req.body &&
                typeof req.body.url === 'string'
                    ? req.body.url
                    : undefined;

            if (!rawUrl) {
                res.status(400).json({ message: 'Missing url', status: 400 });
                return;
            }

            res.json({ reset: resetProviderHost(hostGuard, rawUrl) });
        }
    );
}

export function createWebBackendApp(
    options: WebBackendAppOptions = {}
): Express {
    const app = express();
    const guid = options.guid ?? createGuid;
    const now = options.now ?? (() => new Date());
    const hostGuard =
        options.hostGuard ??
        new HostConnectivityGuard({
            // Host and port only — the provider URL's query string routinely
            // carries Xtream credentials and must never reach a log.
            onOpen: (host) =>
                logger.warn(
                    `${host} is not answering; skipping requests to it for a short while`
                ),
        });
    const clientOrigins = options.clientOrigins ?? getClientOrigins();
    const runtimeBackendUrl =
        options.runtimeBackendUrl ?? process.env['BACKEND_URL'] ?? '/api';
    const providerUrlPolicy: ProviderUrlPolicy = {
        allowPrivateNetworkTargets:
            options.allowPrivateNetworkTargets ??
            isPrivateNetworkProxyAllowed(),
        resolveHostname: options.resolveHostname ?? resolveHostname,
    };
    const maxProviderResponseBytes =
        options.maxProviderResponseBytes ?? providerResponseLimitBytes();
    const httpClient = new ValidatedHttpClient(
        providerUrlPolicy,
        options.httpClient,
        maxProviderResponseBytes
    );
    const providerTargets =
        options.providerTargets ?? new ProviderTargetRegistry();

    const corsMiddleware = cors({
        origin(origin, callback) {
            if (
                !origin ||
                clientOrigins.includes('*') ||
                clientOrigins.includes(origin)
            ) {
                callback(null, true);
                return;
            }
            callback(null, false);
        },
        optionsSuccessStatus: 200,
    });

    mountBackendInfo(app, corsMiddleware, runtimeBackendUrl);

    mountTvSetup(app, corsMiddleware, options.accessToken ?? null);

    mountConfiguredServerStorage(
        app,
        options,
        corsMiddleware,
        storedCatalogueFetcher(httpClient, hostGuard),
        (source, query, signal) =>
            fetchStoredXtream(httpClient, hostGuard, source, query, signal)
    );

    app.options('/provider-targets', corsMiddleware);
    app.post(
        '/provider-targets',
        corsMiddleware,
        express.json({ limit: '16kb' }),
        async (req, res) => {
            const rawUrl =
                req.body &&
                typeof req.body === 'object' &&
                'url' in req.body &&
                typeof req.body.url === 'string'
                    ? req.body.url
                    : undefined;

            if (!rawUrl) {
                res.status(400).json({ message: 'Missing url', status: 400 });
                return;
            }

            const result = await validateProviderUrl(rawUrl, providerUrlPolicy);
            if ('message' in result) {
                res.status(result.status).json(providerUrlErrorBody(result));
                return;
            }

            const targetId = providerTargets.register(result.url);
            res.json({ targetId });
        }
    );

    mountAudioConversion(app, {
        cors: corsMiddleware,
        target: (targetId) => providerTargets.get(targetId),
        openStream: (url, signal) =>
            httpClient.openStream(url, { signal, timeout: 30_000 }),
        options: options.audioConversion,
    });

    mountConnectivityGuardReset(app, corsMiddleware, hostGuard);

    app.get('/parse', corsMiddleware, async (req, res) => {
        // Access verification may have awaited fresh signing keys after the client left.
        if (res.destroyed) return;
        const url = getRegisteredProviderUrl(req, res, providerTargets);
        if (!url) {
            return;
        }

        // Deliberately unguarded, matching Electron, where the breaker is
        // wired into the two portal IPC handlers and not into the playlist or
        // EPG download path. See "Scope" in the contract doc: a download is one
        // request rather than a catalog fan-out, it is usually the direct
        // result of the user asking for it, and it can legitimately run far
        // longer than any portal call.
        // Commit JSON-only browser handling before a heartbeat can send headers.
        // The playlist must keep the same JSON bytes for the Android bridge cap.
        res.set('Content-Type', 'application/json; charset=utf-8');
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Content-Security-Policy', "sandbox; default-src 'none'");
        const reply = hostedJsonReply(
            res,
            options.hostedMode === 'cloudflare' &&
                req.method === 'GET' &&
                req.query.keepAlive === '1',
            (body) => res.end(JSON.stringify(body))
        );
        const upstream = new AbortController();
        const abortUpstream = () => upstream.abort();
        res.once('close', abortUpstream);
        try {
            const result = await handlePlaylistParse({
                guid,
                httpClient,
                now,
                url: url.href,
                signal: upstream.signal,
                timeout:
                    req.query.background === '1'
                        ? PROVIDER_REQUEST_TIMEOUT_MS.backgroundPlaylist
                        : PROVIDER_REQUEST_TIMEOUT_MS.playlist,
                userAgent:
                    typeof req.query.userAgent === 'string'
                        ? req.query.userAgent.trim() || undefined
                        : undefined,
            });
            if (result) {
                reply(
                    result,
                    isPlaylistParseError(result) ? result.status : 200
                );
            }
        } finally {
            res.off('close', abortUpstream);
        }
    });

    app.get('/parse-xml', corsMiddleware, async (req, res) => {
        const url = getRegisteredProviderUrl(req, res, providerTargets);
        if (!url) {
            return;
        }

        // Unguarded for the same reasons as /parse above.
        try {
            const result = await fetchEpgDataFromUrl(
                httpClient,
                url,
                maxProviderResponseBytes
            );
            if (!result) {
                res.status(500).json({
                    message: 'Error, something went wrong',
                    status: 500,
                });
                return;
            }

            res.json(result);
        } catch (error) {
            logProviderRequestFailure({ error, route: '/parse-xml', url });
            const providerError = normalizeProviderError(error);
            res.status(providerError.status).json(providerError);
        }
    });

    app.get('/xtream', corsMiddleware, async (req, res) => {
        const registeredUrl = getRegisteredProviderUrl(
            req,
            res,
            providerTargets
        );
        if (!registeredUrl) {
            return;
        }
        const reply = hostedJsonReply(
            res,
            options.hostedMode === 'cloudflare' && req.method === 'GET'
        );
        const upstream = new AbortController();
        const abortUpstream = () => upstream.abort();
        res.once('close', abortUpstream);

        let guardToken: HostRequestToken | null = null;
        // Its URL is the one actually requested, so a failure on a redirect
        // hop can be told apart from a failure of the endpoint we guarded.
        let request: ProviderHttpRequest | undefined;
        // Whether the provider accepted the TCP connection: a timeout after
        // that is a slow provider, not a dead one.
        let connected = false;
        try {
            // Before URL validation, not after: that step resolves the hostname
            // over DNS, and a dead host is exactly where DNS is slow or failing
            // too. Checking first means an open breaker answers immediately
            // with the fast-fail the caller expects, instead of paying for a
            // lookup and then reporting an unrelated "host could not be
            // resolved". Safe to key on the registered URL because
            // `normalizeXtreamServerUrl` rebuilds from `url.origin`, so
            // normalization can change the path but never the host.
            const admission = admitProviderRequest(
                hostGuard,
                registeredUrl.href
            );
            if (!admission.allowed) {
                // This route answers provider failures with HTTP 200 and an
                // error body; a fast-fail is one of them.
                reply(admission.error);
                return;
            }
            guardToken = admission.token;

            request = buildXtreamGatewayRequest(registeredUrl.href, req.query);
            const response = await httpClient.get(request.url, {
                params: request.params,
                headers: request.headers,
                timeout: request.timeoutMs,
                signal: upstream.signal,
                onConnect: () => {
                    connected = true;
                    reportProviderRequestConnected(hostGuard, guardToken);
                },
            });
            reportProviderRequestSuccess(hostGuard, guardToken);
            guardToken = null;
            upstream.signal.throwIfAborted();

            reply(xtreamGatewayReply(req.query, response.data));
        } catch (error) {
            reportProviderRequestFailure(hostGuard, guardToken, error, {
                countFailures: !upstream.signal.aborted,
                requestUrl: request?.url,
                connected,
            });
            if (upstream.signal.aborted) return;
            logProviderRequestFailure({
                error,
                route: '/xtream',
                url: registeredUrl,
            });
            if (providerQueryValue(req.query, 'connectionTest') === 'true') {
                const wrapped =
                    error instanceof ProviderRequestError ? error : null;
                reply({
                    connectionFailure: wrapped?.policyError
                        ? { kind: 'connection', canTryHttp: false }
                        : describeXtreamConnectionFailure(
                              wrapped?.cause ?? error,
                              wrapped?.initialResponded ?? true
                          ),
                });
            } else {
                reply(normalizeProviderError(error));
            }
        } finally {
            res.off('close', abortUpstream);
            releaseProviderRequest(hostGuard, guardToken);
        }
    });

    app.get('/stalker', corsMiddleware, async (req, res) => {
        const url = getRegisteredProviderUrl(req, res, providerTargets);
        if (!url) {
            return;
        }

        let guardToken: HostRequestToken | null = null;
        let request: StalkerGatewayRequest | undefined;
        // Whether the portal accepted the TCP connection: a timeout after
        // that is a slow portal, not a dead one.
        let connected = false;
        try {
            // Portal credentials reach the portal as the Electron transport's
            // headers, never in its query string (see the builder).
            request = buildStalkerGatewayRequest(url.href, req.query);

            if (request.countsTowardsGuard) {
                const admission = admitProviderRequest(hostGuard, request.url);
                if (!admission.allowed) {
                    // This route answers provider failures with HTTP 200 and
                    // an error body; a fast-fail is one of them.
                    res.json(admission.error);
                    return;
                }
                guardToken = admission.token;
            } else {
                // Endpoint discovery: never policed, never counted, but a
                // candidate that answers still clears the record.
                guardToken = observeProviderRequest(hostGuard, request.url);
            }

            const response = await httpClient.get(request.url, {
                headers: request.headers,
                timeout: request.timeoutMs,
                onConnect: () => {
                    connected = true;
                    reportProviderRequestConnected(hostGuard, guardToken);
                },
            });
            reportProviderRequestSuccess(hostGuard, guardToken);
            guardToken = null;

            res.json(
                stalkerGatewayReply(req.query, response.data, response.finalUrl)
            );
        } catch (error) {
            // Always reported, even for exempt discovery probes: a failure
            // carrying an HTTP response proves the endpoint answered, and
            // dropping that is what lets the breaker open mid-discovery.
            reportProviderRequestFailure(hostGuard, guardToken, error, {
                countFailures: request?.countsTowardsGuard,
                requestUrl: request?.url,
                connected,
            });
            logProviderRequestFailure({ error, route: '/stalker', url });
            res.json(normalizeProviderError(error));
        } finally {
            releaseProviderRequest(hostGuard, guardToken);
        }
    });

    return app;
}

function getRegisteredProviderUrl(
    req: Request,
    res: Response,
    providerTargets: ProviderTargetRegistry
): URL | null {
    const targetId = providerQueryValue(req.query, 'targetId');
    if (!targetId) {
        res.status(400).json({ message: 'Missing targetId', status: 400 });
        return null;
    }

    const targetUrl = providerTargets.get(targetId);
    if (!targetUrl) {
        res.status(PROVIDER_TARGET_NOT_FOUND.status).json(
            PROVIDER_TARGET_NOT_FOUND
        );
        return null;
    }

    return targetUrl;
}

function isPrivateNetworkProxyAllowed(): boolean {
    const value = process.env['IPTVNATOR_PROXY_ALLOW_PRIVATE_NETWORKS'];
    return value === '1' || value === 'true';
}

function getClientOrigins(): string[] {
    const configured = process.env['CLIENT_URL']
        ?.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

    if (configured?.length) {
        return configured;
    }

    // Production default matches the documented self-hosted setup
    // (docker/docker-compose.yml maps the PWA to port 4333). The Docker image
    // sets CLIENT_URL explicitly; this fallback only covers manual runs.
    return process.env['NODE_ENV'] === 'development' ||
        process.env['NODE_ENV'] === 'dev'
        ? ['http://localhost:4200']
        : ['http://localhost:4333'];
}

async function handlePlaylistParse(options: {
    readonly guid: () => string;
    readonly httpClient: WebBackendHttpClient;
    readonly now: () => Date;
    readonly url: string;
    readonly signal: AbortSignal;
    readonly timeout: number;
    readonly userAgent?: string;
}): Promise<Record<string, unknown> | PlaylistParseError | undefined> {
    try {
        const response = await options.httpClient.get<string>(options.url, {
            timeout: options.timeout,
            signal: options.signal,
            ...(options.userAgent
                ? { headers: { 'User-Agent': options.userAgent } }
                : {}),
        });
        options.signal.throwIfAborted();
        return createUrlPlaylistImport(response.data, {
            url: options.url,
            guid: options.guid,
            now: options.now,
            userAgent: options.userAgent,
        });
    } catch (error) {
        if (options.signal.aborted) return;
        logProviderRequestFailure({ error, route: '/parse', url: options.url });
        if (
            error instanceof ProviderRequestError &&
            error.cause instanceof ProviderResponseTooLargeError
        )
            return normalizeProviderError(error);
        if (error instanceof ProviderRequestError && error.policyError) {
            return providerUrlErrorBody(error.policyError);
        }
        const providerError = (
            error instanceof ProviderRequestError ? error.cause : error
        ) as ProviderError;
        if (providerError?.response?.statusText !== undefined) {
            return {
                status: providerError.response.status ?? 500,
                message: providerError.response.statusText,
            };
        }
        const code = collectProviderErrorCodes(providerError)[0];
        return {
            status: providerError?.response?.status ?? 500,
            message: code
                ? `Error, something went wrong (${code})`
                : 'Error, something went wrong',
            ...(code ? { code } : {}),
        };
    }
}

async function fetchEpgDataFromUrl(
    httpClient: WebBackendHttpClient,
    url: URL,
    maxBytes: number
): Promise<unknown> {
    const href = url.href;
    const response = await httpClient.get<ArrayBuffer | string>(href, {
        timeout: PROVIDER_REQUEST_TIMEOUT_MS.epg,
        ...(url.pathname.endsWith('.gz')
            ? { responseType: 'arraybuffer' }
            : {}),
    });
    const xml = url.pathname.endsWith('.gz')
        ? decodeProviderGzip(
              Buffer.from(response.data as ArrayBuffer),
              maxBytes
          )
        : response.data.toString();
    return epgParser.parse(xml);
}

function isPlaylistParseError(
    result: Record<string, unknown> | PlaylistParseError
): result is PlaylistParseError {
    return (
        typeof (result as PlaylistParseError).status === 'number' &&
        typeof (result as PlaylistParseError).message === 'string'
    );
}

function createGuid(): string {
    return Math.random().toString(36).slice(2);
}
