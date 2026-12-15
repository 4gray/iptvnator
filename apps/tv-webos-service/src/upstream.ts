import * as http from 'http';
import * as https from 'https';
import { PassThrough, Transform, type Readable } from 'stream';
import * as zlib from 'zlib';
import { Cancellation } from './cancellation';

/** Provider failure in the web backend's normalized shape: HTTP status text or Bad Gateway. */
export class UpstreamError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string
    ) {
        super(message);
    }
}

export interface UpstreamOptions {
    readonly headers?: Record<string, string>;
    /** Inactivity budget: connection, headers and each body chunk. */
    readonly timeoutMs: number;
    readonly maxBytes: number;
    readonly cancel: Cancellation;
}

export interface UpstreamResponse {
    readonly status: number;
    readonly body: Buffer;
    /** Address of the hop that ended the redirect chain. */
    readonly finalUrl: string;
}

/**
 * A successful provider response whose decoded body is read as it arrives.
 * It ends with `end`, or with one `error` event (an {@link UpstreamError}
 * for inactivity, the size limit, a dropped connection or cancellation) and
 * no `end`. Cancelling the request's {@link Cancellation} stops the download.
 */
export interface UpstreamStream {
    readonly status: number;
    readonly body: Readable;
    /** Address of the hop that ended the redirect chain. */
    readonly finalUrl: string;
}

export type UpstreamFetch = (
    url: string,
    options: UpstreamOptions
) => Promise<UpstreamResponse>;

export type UpstreamOpen = (
    url: string,
    options: UpstreamOptions
) => Promise<UpstreamStream>;

interface Hop {
    readonly status: number;
    readonly statusText: string;
    readonly location?: string;
    /** The decoded body of a final 2xx response, handed over unread. */
    readonly body?: Readable;
}

const REDIRECTS = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 5;
// Same scope as the web backend: credentials never follow a cross-origin redirect.
const SENSITIVE_HEADERS = [
    'authorization',
    'cookie',
    'proxy-authorization',
    'sn',
    'host',
];

const badGateway = (message: string, code?: string) =>
    new UpstreamError(message, 502, code);

function transportError(error: NodeJS.ErrnoException) {
    return error.code
        ? badGateway(`Bad Gateway (${error.code})`, error.code)
        : badGateway('Bad Gateway');
}

function httpTarget(value: string, base?: URL): URL {
    let url: URL;
    try {
        url = new URL(value, base);
    } catch {
        throw badGateway('Redirect location is not a valid URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
        throw badGateway('Unsupported provider protocol');
    url.hash = '';
    return url;
}

/** Adds the zlib header a raw deflate body lacks, as the web backend's axios does. */
function zlibHeader(): Transform {
    let first = true;
    return new Transform({
        transform(chunk: Buffer, _encoding, done) {
            if (first && chunk.length) {
                first = false;
                if (chunk[0] !== 0x78) this.push(Buffer.from([0x78, 0x9c]));
            }
            done(undefined, chunk);
        },
    });
}

/**
 * As lenient as the web backend: a gzip body without its trailer and a raw
 * deflate body still decode. A dropped connection is caught as `aborted`.
 */
function decoded(response: http.IncomingMessage): NodeJS.ReadableStream {
    const encoding = String(response.headers['content-encoding'] ?? '')
        .trim()
        .toLowerCase();
    const lenient = {
        flush: zlib.constants.Z_SYNC_FLUSH,
        finishFlush: zlib.constants.Z_SYNC_FLUSH,
    };
    if (encoding === 'gzip' || encoding === 'x-gzip')
        return response.pipe(zlib.createUnzip(lenient));
    if (encoding === 'deflate')
        return response.pipe(zlibHeader()).pipe(zlib.createUnzip(lenient));
    return response;
}

function requestOnce(
    url: URL,
    headers: Record<string, string>,
    options: UpstreamOptions
): Promise<Hop> {
    return new Promise((resolve, reject) => {
        let ended = false;
        let body: PassThrough | undefined;
        let source: NodeJS.ReadableStream | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const client = url.protocol === 'https:' ? https : http;
        const request = client.request({
            protocol: url.protocol,
            hostname: url.hostname.replace(/^\[|\]$/g, ''),
            port: url.port || undefined,
            path: `${url.pathname}${url.search}`,
            method: 'GET',
            headers: { 'Accept-Encoding': 'gzip, deflate', ...headers },
        });
        const stop = () => {
            ended = true;
            if (timer) clearTimeout(timer);
            options.cancel.off(onCancel);
        };
        // Before the body is handed over a failure rejects; afterwards it is the body's error.
        const fail = (error: Error) => {
            if (ended) return;
            stop();
            request.abort();
            if (!body) return reject(error);
            if (source) source.unpipe(body);
            const handed = body;
            // An error event rather than destroy(): on Node 8 a destroyed
            // PassThrough ends before it errors, which would pass a cut body
            // off as complete. The body then never ends. Its reader attaches
            // in the turn the body is handed over, so this waits for that.
            setImmediate(() => handed.emit('error', error));
        };
        const touch = () => {
            if (ended) return;
            if (timer) clearTimeout(timer);
            timer = setTimeout(
                () => fail(badGateway('Bad Gateway (ETIMEDOUT)', 'ETIMEDOUT')),
                options.timeoutMs
            );
        };
        const onCancel = () =>
            fail(new UpstreamError('Request cancelled', 499, 'CANCELLED'));
        options.cancel.on(onCancel);
        touch();
        request.on('error', (error) => fail(transportError(error)));
        request.on('response', (response) => {
            touch();
            const status = response.statusCode ?? 0;
            const statusText = response.statusMessage ?? '';
            const redirect = REDIRECTS.indexOf(status) >= 0;
            if (redirect || status < 200 || status >= 300) {
                const location = response.headers.location;
                // Only the status and location are read. Closing now, not
                // draining, keeps a body that never ends from holding the
                // socket once the timer and cancellation are gone.
                response.on('error', () => undefined);
                stop();
                request.abort();
                if (redirect && !location)
                    return reject(
                        badGateway(
                            'Redirect response did not include a location'
                        )
                    );
                resolve({
                    status,
                    statusText,
                    location: redirect ? location : undefined,
                });
                return;
            }
            let size = 0;
            const decodedBody = decoded(response);
            const handed = new PassThrough();
            source = decodedBody;
            body = handed;
            response.on('data', touch);
            response.on('aborted', () =>
                fail(badGateway('Bad Gateway (ECONNRESET)', 'ECONNRESET'))
            );
            decodedBody.on('data', (chunk: Buffer) => {
                size += chunk.length;
                if (size > options.maxBytes)
                    fail(
                        new UpstreamError(
                            'Provider response exceeds the configured size limit',
                            413,
                            'PROVIDER_RESPONSE_TOO_LARGE'
                        )
                    );
            });
            decodedBody.on('error', (error: NodeJS.ErrnoException) =>
                fail(transportError(error))
            );
            decodedBody.on('end', stop);
            // A reader that keeps up is activity while backpressure pauses the provider.
            handed.on('drain', touch);
            // Readers listen for failures themselves; a late one must not end the service.
            handed.on('error', () => undefined);
            decodedBody.pipe(handed);
            resolve({ status, statusText, body: handed });
        });
        request.end();
    });
}

function withoutCredentials(headers: Record<string, string>) {
    const kept: Record<string, string> = {};
    Object.keys(headers)
        .filter((name) => SENSITIVE_HEADERS.indexOf(name.toLowerCase()) < 0)
        .forEach((name) => {
            kept[name] = headers[name];
        });
    return kept;
}

/**
 * GET with the web backend's provider rules: five redirects at most, no
 * cycles, credentials only on the original origin, and HTTP failures
 * reported with their status and status text. The body is read as it
 * arrives, so a large list never has to be held whole on the TV.
 */
export const openUpstream: UpstreamOpen = async (target, options) => {
    let url = httpTarget(target);
    let headers: Record<string, string> = { ...options.headers };
    const visited: string[] = [];
    for (let redirects = 0; ; redirects++) {
        if (visited.indexOf(url.href) >= 0)
            throw badGateway('Redirect cycle detected');
        visited.push(url.href);
        const hop = await requestOnce(url, headers, options);
        if (hop.body)
            return { status: hop.status, body: hop.body, finalUrl: url.href };
        if (hop.location === undefined)
            throw new UpstreamError(
                hop.statusText || 'Bad Gateway',
                hop.status || 502
            );
        if (redirects >= MAX_REDIRECTS) throw badGateway('Too many redirects');
        const next = httpTarget(hop.location, url);
        if (next.origin !== url.origin) headers = withoutCredentials(headers);
        url = next;
    }
};

/** Reads a whole body; its stream errors (inactivity, size, cancellation) reject. */
export function readAll(body: NodeJS.ReadableStream): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        body.on('data', (chunk: Buffer) => chunks.push(chunk));
        body.on('error', reject);
        body.on('end', () => resolve(Buffer.concat(chunks)));
    });
}

/** {@link openUpstream} with the whole body, for routes that parse it. */
export const fetchUpstream: UpstreamFetch = async (target, options) => {
    const response = await openUpstream(target, options);
    return {
        status: response.status,
        body: await readAll(response.body),
        finalUrl: response.finalUrl,
    };
};
