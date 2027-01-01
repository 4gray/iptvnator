import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createServer,
    IncomingMessage,
    Server,
    ServerResponse,
} from 'node:http';
import { once } from 'node:events';
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { Cancellation } from './cancellation';
import {
    fetchUpstream,
    openUpstream,
    UpstreamError,
    UpstreamOptions,
} from './upstream';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function serve(t: { after(fn: () => void): void }, handler: Handler) {
    const server: Server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const address = server.address() as { port: number };
    return `http://127.0.0.1:${address.port}`;
}

const options = (
    overrides: Partial<UpstreamOptions> = {}
): UpstreamOptions => ({
    timeoutMs: 5000,
    maxBytes: 1024 * 1024,
    cancel: new Cancellation(),
    ...overrides,
});

const STALKER_HEADERS = {
    Cookie: 'mac=00:1A:79:00:00:01',
    Authorization: 'Bearer synthetic-token',
    SN: 'SYNTHETIC0001',
    'X-User-Agent': 'Model: MAG250; Link: WiFi',
};

test('same-origin redirects keep identity headers; another origin receives none of the credentials', async (t) => {
    const seen: Record<string, string | undefined>[] = [];
    const record = (req: IncomingMessage) =>
        seen.push({
            cookie: req.headers.cookie,
            authorization: req.headers.authorization,
            sn: req.headers.sn as string | undefined,
            agent: req.headers['x-user-agent'] as string | undefined,
        });
    const other = await serve(t, (req, res) => {
        record(req);
        res.end('{"js":true}');
    });
    const origin = await serve(t, (req, res) => {
        record(req);
        res.writeHead(302, {
            Location: req.url === '/first' ? '/second' : `${other}/final`,
        });
        res.end();
    });
    const response = await fetchUpstream(
        `${origin}/first`,
        options({ headers: STALKER_HEADERS })
    );
    assert.equal(response.finalUrl, `${other}/final`);
    assert.equal(response.body.toString(), '{"js":true}');
    assert.equal(seen[1].cookie, STALKER_HEADERS.Cookie);
    assert.deepEqual(seen[2], {
        cookie: undefined,
        authorization: undefined,
        sn: undefined,
        agent: STALKER_HEADERS['X-User-Agent'],
    });
});

test('redirect chains stop at five hops, at cycles and at a missing location', async (t) => {
    const chain = await serve(t, (req, res) => {
        const hop = Number(req.url?.slice(1));
        res.writeHead(302, { Location: `/${hop + 1}` });
        res.end();
    });
    await assert.rejects(fetchUpstream(`${chain}/0`, options()), {
        message: 'Too many redirects',
        status: 502,
    });
    const cycle = await serve(t, (req, res) => {
        res.writeHead(302, { Location: req.url === '/a' ? '/b' : '/a' });
        res.end();
    });
    await assert.rejects(fetchUpstream(`${cycle}/a`, options()), {
        message: 'Redirect cycle detected',
    });
    const bare = await serve(t, (_req, res) => {
        res.writeHead(301);
        res.end();
    });
    await assert.rejects(fetchUpstream(bare, options()), {
        message: 'Redirect response did not include a location',
    });
});

test('HTTP failures keep status and status text; compressed bodies are decoded', async (t) => {
    const base = await serve(t, (req, res) => {
        if (req.url === '/denied') {
            res.writeHead(403, 'Forbidden');
            res.end('denied');
            return;
        }
        res.writeHead(200, { 'Content-Encoding': 'gzip' });
        res.end(gzipSync('#EXTM3U'));
    });
    await assert.rejects(
        fetchUpstream(`${base}/denied`, options()),
        (error: unknown) =>
            error instanceof UpstreamError &&
            error.status === 403 &&
            error.message === 'Forbidden'
    );
    const response = await fetchUpstream(`${base}/list.m3u`, options());
    assert.equal(response.body.toString(), '#EXTM3U');
});

test('gzip without its trailer and deflate with or without a zlib header decode, as in the web backend', async (t) => {
    const text = `#EXTM3U\n${'#EXTINF:-1,Synthetic\nhttp://media.example/1.ts\n'.repeat(200)}`;
    const gzip = gzipSync(text);
    const bodies: Record<string, [string, Buffer]> = {
        '/trailerless': ['gzip', gzip.subarray(0, gzip.length - 8)],
        '/deflate': ['deflate', deflateSync(text)],
        '/raw-deflate': ['deflate', deflateRawSync(text)],
    };
    const base = await serve(t, (req, res) => {
        const [encoding, body] = bodies[req.url ?? ''];
        res.writeHead(200, { 'Content-Encoding': encoding });
        res.end(body);
    });
    for (const path of Object.keys(bodies))
        assert.equal(
            (await fetchUpstream(`${base}${path}`, options())).body.toString(),
            text,
            path
        );
});

test('a refused or redirected answer is closed at once, even when its body never ends', async (t) => {
    const closed: Promise<unknown>[] = [];
    const base = await serve(t, (req, res) => {
        closed.push(once(res, 'close'));
        if (req.url === '/moved') res.writeHead(302, { Location: '/denied' });
        else res.writeHead(403, 'Forbidden');
        // The body never ends: only the client can close this connection.
        res.write('partial');
    });
    await assert.rejects(fetchUpstream(`${base}/moved`, options()), {
        status: 403,
        message: 'Forbidden',
    });
    const outcome = await Promise.race([
        Promise.all(closed).then(() => 'closed'),
        new Promise((resolve) => setTimeout(resolve, 2000, 'open').unref()),
    ]);
    assert.equal(outcome, 'closed', 'no provider socket stays open');
    assert.equal(closed.length, 2);
});

test('a body is read as it arrives, and a reader that keeps up is not a silent provider', async (t) => {
    const payload = 'x'.repeat(2 * 1024 * 1024);
    const base = await serve(t, (_req, res) => res.end(payload));
    const response = await openUpstream(
        `${base}/list`,
        options({ timeoutMs: 100, maxBytes: 4 * 1024 * 1024 })
    );
    let received = 0;
    const started = Date.now();
    await new Promise<void>((resolve, reject) => {
        response.body.on('data', (chunk: Buffer) => {
            received += chunk.length;
            response.body.pause();
            setTimeout(() => response.body.resume(), 20);
        });
        response.body.on('end', resolve);
        response.body.on('error', reject);
    });
    assert.equal(received, payload.length);
    assert(
        Date.now() - started > 100,
        'reading outlasted the inactivity budget'
    );
});

test('size, inactivity, refusal and cancellation end the request with backend-shaped errors', async (t) => {
    const closed: Record<string, Promise<unknown>> = {};
    const base = await serve(t, (req, res) => {
        if (req.url === '/large') return void res.end('x'.repeat(2048));
        // A reply that never ends closes only with its connection.
        closed[req.url ?? ''] = once(res, 'close');
    });
    await assert.rejects(
        fetchUpstream(`${base}/large`, options({ maxBytes: 1024 })),
        { status: 413, code: 'PROVIDER_RESPONSE_TOO_LARGE' }
    );
    await assert.rejects(
        fetchUpstream(`${base}/silent`, options({ timeoutMs: 100 })),
        { status: 502, code: 'ETIMEDOUT' }
    );
    const cancel = new Cancellation();
    const pending = fetchUpstream(`${base}/cancelled`, options({ cancel }));
    setTimeout(() => cancel.cancel(), 50);
    await assert.rejects(pending, { status: 499, code: 'CANCELLED' });
    const outcome = await Promise.race([
        closed['/cancelled'].then(() => 'closed'),
        new Promise((resolve) => setTimeout(resolve, 2000, 'open').unref()),
    ]);
    assert.equal(
        outcome,
        'closed',
        'cancelling closes the provider connection'
    );
    const refused = createServer();
    refused.listen(0, '127.0.0.1');
    await once(refused, 'listening');
    const port = (refused.address() as { port: number }).port;
    refused.close();
    await once(refused, 'close');
    await assert.rejects(
        fetchUpstream(`http://127.0.0.1:${port}/`, options()),
        {
            status: 502,
            code: 'ECONNREFUSED',
            message: 'Bad Gateway (ECONNREFUSED)',
        }
    );
});
