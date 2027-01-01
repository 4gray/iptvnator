import { ProviderAxiosTransport } from './provider-axios-transport';
import {
    discardProviderBody,
    discardProviderErrorBody,
    readProviderBody,
    DEFAULT_PROVIDER_RESPONSE_BYTES,
    ProviderResponseTooLargeError,
} from './provider-response';
import axios, { AxiosRequestConfig } from 'axios';
import { Agent as HttpAgent, ClientRequest } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { isIP, LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { ProviderRequestError } from './provider-request-error';
import { ProviderUrlPolicy, validateProviderUrl } from './provider-url-policy';

export interface WebBackendHttpGetOptions {
    readonly headers?: Record<string, string>;
    readonly params?: Record<string, string>;
    readonly responseType?: 'arraybuffer';
    readonly timeout?: number;
    readonly signal?: AbortSignal;
    /**
     * Called once a hop's TCP connection is established. The host guard uses
     * it to tell a provider that never accepted the connection from one that
     * accepted it and then went silent. Honoured by the transport, which owns
     * the `ClientRequest` (see `ProviderAxiosTransport`).
     */
    readonly onConnect?: () => void;
}

export type ProviderTransportOptions = Omit<
    WebBackendHttpGetOptions,
    'responseType'
> &
    Pick<
        AxiosRequestConfig,
        | 'responseType'
        | 'maxRedirects'
        | 'validateStatus'
        | 'httpAgent'
        | 'httpsAgent'
        | 'proxy'
        | 'adapter'
    >;

export interface WebBackendHttpResponse<T> {
    readonly data: T;
    readonly status: number;
    readonly statusText?: string;
    readonly request?: ClientRequest;
    readonly headers: { readonly location?: string };
    /** Address of the hop that ended the redirect chain. */
    readonly finalUrl?: string;
}

/** Injected transports must honor the same options and status contract as axios. */
export interface WebBackendHttpClient {
    get<T>(
        url: string,
        options?: ProviderTransportOptions
    ): Promise<WebBackendHttpResponse<T>>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_HEADERS = new Set([
    'authorization',
    'cookie',
    'proxy-authorization',
    'sn',
]);

export class ValidatedHttpClient implements WebBackendHttpClient {
    constructor(
        private readonly policy: ProviderUrlPolicy,
        private readonly transport: WebBackendHttpClient = new ProviderAxiosTransport(),
        private readonly maxResponseBytes = DEFAULT_PROVIDER_RESPONSE_BYTES
    ) {}

    get<T>(
        rawUrl: string,
        options: WebBackendHttpGetOptions = {}
    ): Promise<WebBackendHttpResponse<T>> {
        return this.request<T>(rawUrl, options, false);
    }

    /**
     * Opens the body as a stream instead of buffering it, for media that has
     * no end. Every hop passes the same validation and pinning as `get`. The
     * caller owns the stream and must destroy it; `timeout` covers each hop up
     * to its response headers only.
     */
    openStream(
        rawUrl: string,
        options: Omit<WebBackendHttpGetOptions, 'responseType'> = {}
    ): Promise<WebBackendHttpResponse<Readable>> {
        return this.request<Readable>(rawUrl, options, true);
    }

    private async request<T>(
        rawUrl: string,
        options: WebBackendHttpGetOptions,
        streamed: boolean
    ): Promise<WebBackendHttpResponse<T>> {
        let currentUrl = rawUrl;
        let params = options.params;
        let headers = options.headers;
        let initialResponded = false;
        const visited = new Set<string>();
        try {
            for (let redirects = 0; ; redirects++) {
                options.signal?.throwIfAborted();
                const target = await validateProviderUrl(
                    currentUrl,
                    this.policy
                );
                options.signal?.throwIfAborted();
                if ('message' in target) {
                    throw new ProviderRequestError(
                        initialResponded,
                        target.lookupError,
                        target
                    );
                }
                // Match axios serialization once. Location is resolved against
                // the URL actually sent; original params are never replayed.
                const sentUrl = new URL(
                    axios.getUri({ url: target.url.href, params })
                );
                sentUrl.hash = '';
                if (visited.has(sentUrl.href))
                    throw redirectError('Redirect cycle detected');
                visited.add(sentUrl.href);
                const lookup = pinnedLookup(target.addresses);
                // Fresh agents prevent socket-pool reuse across validations.
                // Empty proxyEnv also disables Node's native env proxy support.
                // Routing the hosted web-backend and the Docker/PWA server
                // through a configured proxy is a FOLLOW-UP PR (issue #153,
                // point 7); this layer stays direct for now.
                const agentOptions = { lookup, proxyEnv: {} };
                const httpAgent = new HttpAgent(agentOptions);
                const httpsAgent = new HttpsAgent(agentOptions);
                let response: WebBackendHttpResponse<T>;
                let bodyOwnsAgents = false;
                try {
                    response = await this.transport.get<T>(target.url.href, {
                        ...options,
                        headers,
                        params,
                        adapter: 'http',
                        proxy: false,
                        maxRedirects: 0,
                        responseType: 'stream',
                        httpAgent,
                        httpsAgent,
                        validateStatus: (status) =>
                            REDIRECT_STATUSES.has(status) ||
                            (status >= 200 && status < 300),
                    });
                    if (streamed && !REDIRECT_STATUSES.has(response.status)) {
                        // The pinned sockets carry the body, so they live
                        // until the caller closes it.
                        bodyOwnsAgents = true;
                        (response.data as Readable).once('close', () => {
                            httpAgent.destroy();
                            httpsAgent.destroy();
                        });
                        return { ...response, finalUrl: target.url.href };
                    }
                    if (!REDIRECT_STATUSES.has(response.status)) {
                        return await this.readBody(
                            response,
                            target.url.href,
                            options
                        );
                    }
                    initialResponded = true;
                    discardProviderBody(response.data);
                } catch (error) {
                    discardProviderErrorBody(error);
                    throw error;
                } finally {
                    if (!bodyOwnsAgents) {
                        httpAgent.destroy();
                        httpsAgent.destroy();
                    }
                }
                if (redirects >= 5) throw redirectError('Too many redirects');
                const location = response.headers.location;
                if (!location)
                    throw redirectError(
                        'Redirect response did not include a location'
                    );
                let nextUrl: URL;
                try {
                    nextUrl = new URL(location, sentUrl);
                } catch {
                    throw redirectError('Redirect location is not a valid URL');
                }
                if (nextUrl.origin !== sentUrl.origin) {
                    headers = Object.fromEntries(
                        Object.entries(headers ?? {}).filter(
                            ([name]) =>
                                !SENSITIVE_HEADERS.has(name.toLowerCase()) &&
                                name.toLowerCase() !== 'host'
                        )
                    );
                }
                params = undefined;
                currentUrl = nextUrl.href;
            }
        } catch (error) {
            if (error instanceof ProviderRequestError) throw error;
            throw new ProviderRequestError(initialResponded, error);
        }
    }

    private async readBody<T>(
        response: WebBackendHttpResponse<T>,
        finalUrl: string,
        options: WebBackendHttpGetOptions
    ): Promise<WebBackendHttpResponse<T>> {
        try {
            return {
                ...response,
                finalUrl,
                data: await readProviderBody(
                    response.data,
                    options.responseType === 'arraybuffer',
                    options.timeout,
                    response.request?.socket ?? undefined,
                    this.maxResponseBytes
                ),
            };
        } catch (error) {
            if (axios.isCancel(error)) throw error;
            if (error instanceof ProviderResponseTooLargeError) {
                throw Object.assign(error, {
                    response: { status: response.status },
                });
            }
            // A broken/stalled body still proves the endpoint
            // answered. Preserve buffered axios error semantics.
            throw Object.assign(new Error('Provider response body failed'), {
                cause: error,
                response: {
                    status: response.status,
                    statusText: response.statusText,
                },
            });
        }
    }
}

function redirectError(message: string): ProviderRequestError {
    return new ProviderRequestError(true, undefined, { message, status: 502 });
}

function pinnedLookup(addresses: readonly string[]): LookupFunction {
    const records = addresses.map((address) => ({
        address,
        family: isIP(address),
    }));
    return (_hostname, options, callback) => {
        const eligible = options.family
            ? records.filter((record) => record.family === options.family)
            : records;
        if (!eligible.length) {
            callback(
                Object.assign(
                    new Error('No validated address for the requested family'),
                    { code: 'ENOTFOUND' }
                ),
                []
            );
        } else if (options.all) {
            callback(null, eligible);
        } else {
            callback(null, eligible[0].address, eligible[0].family);
        }
    };
}
