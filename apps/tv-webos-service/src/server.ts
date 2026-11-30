import * as http from 'http';
import { randomBytes, timingSafeEqual } from 'crypto';
import {
    PROVIDER_GATEWAY_TOKEN_REJECTED,
    PROVIDER_REPLY_HEADER,
    PROVIDER_TARGET_NOT_FOUND,
    type ProviderQuery,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { Cancellation } from './cancellation';
import {
    parseRoute,
    ProviderRoute,
    stalkerRoute,
    StreamedRouteReply,
    xtreamRoute,
} from './routes';
import {
    fetchUpstream,
    openUpstream,
    UpstreamFetch,
    UpstreamOpen,
} from './upstream';
import {
    failureName,
    requestName,
    requestRecord,
    ServiceLog,
} from './service-log';

export interface ProviderServiceOptions {
    /** Every request must present it as a Bearer token. */
    readonly token: string;
    readonly fetch?: UpstreamFetch;
    readonly open?: UpstreamOpen;
    readonly maxBytes?: number;
    readonly guid?: () => string;
    readonly now?: () => Date;
    /** Recent events, served at `/log` for the app's Diagnostics. */
    readonly log?: ServiceLog;
}

const ROUTES: Record<string, ProviderRoute> = {
    '/xtream': xtreamRoute,
    '/stalker': stalkerRoute,
    '/parse': parseRoute,
};
const MAX_TARGETS = 256;
const MAX_TARGET_BODY_BYTES = 16 * 1024;
/** Replies the size limit cut that the app may still ask about. */
const MAX_CUT_REPLIES = 32;
/**
 * Lists are relayed, not held here, so this bounds what the TV app must
 * parse. A 200,000-title Xtream movie list is about 80 MB; on webOS 5 one
 * adds about 52 MB to the app's 273 MB heap beside the other lists.
 */
export const MAX_PROVIDER_RESPONSE_BYTES = 128 * 1024 * 1024;
const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
};

const JSON_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
};

function send(res: http.ServerResponse, status: number, body: unknown) {
    if (res.headersSent || res.finished) return;
    const text = JSON.stringify(body);
    res.writeHead(status, {
        ...JSON_HEADERS,
        'Content-Length': Buffer.byteLength(text),
    });
    res.end(text);
}

/** A provider failure after the reply started can only end it early. */
function relay(
    res: http.ServerResponse,
    reply: StreamedRouteReply,
    record: ReturnType<typeof requestRecord>,
    cutForSize: (id: string) => void
) {
    let bytes = 0;
    const id = randomBytes(8).toString('hex');
    res.writeHead(reply.status, {
        ...JSON_HEADERS,
        [PROVIDER_REPLY_HEADER]: id,
        'Access-Control-Expose-Headers': PROVIDER_REPLY_HEADER,
    });
    res.write(reply.prefix);
    reply.payload.on('error', (error) => {
        record.stopped(bytes, error);
        // Kept before the reply ends, so the app can tell the size limit
        // from a dropped connection as soon as its reading fails.
        if (failureName(error) === 'PROVIDER_RESPONSE_TOO_LARGE')
            cutForSize(id);
        res.destroy();
    });
    reply.payload.on('end', () => {
        record.relayed(bytes);
        res.end(reply.suffix);
    });
    reply.payload.pipe(res, { end: false });
    // Counted after piping, so the count never starts the flow on its own.
    reply.payload.on('data', (chunk: Buffer | string) => {
        bytes +=
            typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
    });
}

function authorized(header: string | undefined, token: Buffer) {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '');
    if (!match) return false;
    const given = Buffer.from(match[1]);
    return given.length === token.length && timingSafeEqual(given, token);
}

function readBody(req: http.IncomingMessage): Promise<string | undefined> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];
        let size = 0;
        // Oversized bodies are drained, not kept, so the 413 reply still arrives.
        req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size <= MAX_TARGET_BODY_BYTES) chunks.push(chunk);
        });
        req.on('end', () =>
            resolve(
                size > MAX_TARGET_BODY_BYTES
                    ? undefined
                    : Buffer.concat(chunks).toString('utf8')
            )
        );
        req.on('error', () => resolve(undefined));
    });
}

/** The registration rule of the TV client: HTTP(S) without embedded login details. */
function providerUrl(body: string): string | undefined {
    try {
        const value: unknown = JSON.parse(body);
        const raw =
            value && typeof value === 'object'
                ? (value as { url?: unknown }).url
                : undefined;
        if (typeof raw !== 'string') return undefined;
        const url = new URL(raw.trim());
        return /^https?:$/.test(url.protocol) && !url.username && !url.password
            ? url.href
            : undefined;
    } catch {
        return undefined;
    }
}

function queryOf(url: URL): ProviderQuery {
    const query: Record<string, string | string[]> = {};
    url.searchParams.forEach((value, key) => {
        const current = query[key];
        if (current === undefined) query[key] = value;
        else if (Array.isArray(current)) current.push(value);
        else query[key] = [current, value];
    });
    return query;
}

/**
 * Loopback HTTP server for the TV app: the provider routes of the web backend
 * (`provider-targets`, `xtream`, `stalker`, `parse`) with the same request and
 * reply shapes. Credentials travel only to the registered provider.
 */
export function createProviderService(
    options: ProviderServiceOptions
): http.Server {
    const token = Buffer.from(options.token);
    const targets = new Map<string, string>();
    const fetch = options.fetch ?? fetchUpstream;
    const open = options.open ?? openUpstream;
    const guid = options.guid ?? (() => randomBytes(8).toString('hex'));
    const now = options.now ?? (() => new Date());
    const log = options.log ?? new ServiceLog();
    // Ids of replies cut at the size limit, oldest first.
    const cut = new Set<string>();
    const cutForSize = (id: string) => {
        cut.add(id);
        if (cut.size > MAX_CUT_REPLIES)
            cut.delete(cut.values().next().value as string);
    };
    async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, {
                ...CORS_HEADERS,
                ...(req.headers['access-control-request-private-network']
                    ? { 'Access-Control-Allow-Private-Network': 'true' }
                    : {}),
            });
            res.end();
            return;
        }
        if (!authorized(req.headers.authorization, token)) {
            log.warn('Refused a request without this start’s token');
            send(res, 401, PROVIDER_GATEWAY_TOKEN_REJECTED);
            return;
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/health') {
            send(res, 200, { status: 'ok', service: 'iptvnator-tv-service' });
            return;
        }
        if (req.method === 'GET' && url.pathname === '/log') {
            send(res, 200, { entries: log.list() });
            return;
        }
        if (req.method === 'GET' && url.pathname.startsWith('/replies/')) {
            send(res, 200, {
                cutForSize: cut.has(url.pathname.slice('/replies/'.length)),
            });
            return;
        }
        if (req.method === 'POST' && url.pathname === '/provider-targets') {
            const body = await readBody(req);
            if (body === undefined) {
                send(res, 413, { message: 'Request too large', status: 413 });
                return;
            }
            const target = providerUrl(body);
            if (!target) {
                send(res, 400, {
                    message: 'Invalid provider URL',
                    status: 400,
                });
                return;
            }
            const targetId = randomBytes(16).toString('hex');
            targets.set(targetId, target);
            if (targets.size > MAX_TARGETS)
                targets.delete(targets.keys().next().value as string);
            send(res, 200, { targetId });
            return;
        }
        const route = req.method === 'GET' ? ROUTES[url.pathname] : undefined;
        if (!route) {
            send(res, 404, { message: 'Not found', status: 404 });
            return;
        }
        const targetId = url.searchParams.get('targetId')?.trim();
        if (!targetId) {
            send(res, 400, { message: 'Missing targetId', status: 400 });
            return;
        }
        const target = targets.get(targetId);
        if (!target) {
            log.info('Unknown provider target; the app registers it again');
            send(res, 404, PROVIDER_TARGET_NOT_FOUND);
            return;
        }
        const query = queryOf(url);
        const record = requestRecord(
            log,
            requestName(url.pathname.slice(1), query)
        );
        const cancel = new Cancellation();
        const disconnected = () => cancel.cancel();
        res.on('close', disconnected);
        const reply = await route({
            query,
            target,
            cancel,
            fetch,
            open,
            maxBytes: options.maxBytes ?? MAX_PROVIDER_RESPONSE_BYTES,
            guid,
            now,
        });
        if ('prefix' in reply) {
            if (cancel.cancelled) {
                record.left();
                // The client left: the cancelled provider stream ends with an error nobody reads.
                reply.payload.on('error', () => undefined);
                reply.payload.resume();
                return;
            }
            // Leaving mid-relay still cancels the provider request.
            res.on('finish', () => res.removeListener('close', disconnected));
            relay(res, reply, record, cutForSize);
            return;
        }
        res.removeListener('close', disconnected);
        if (cancel.cancelled) {
            record.left();
            return;
        }
        record.answered(reply.status, reply.body);
        send(res, reply.status, reply.body);
    }
    const server = http.createServer((req, res) => {
        handle(req, res).catch((error) => {
            log.error(
                `A request failed inside the service (${failureName(error)})`
            );
            send(res, 500, { message: 'Internal error', status: 500 });
        });
    });
    // Node 8 closes a socket after two idle minutes, even while its reply
    // waits for a slow provider. Provider inactivity, the client deadline
    // and disconnection bound each request instead.
    server.setTimeout(0);
    return server;
}
