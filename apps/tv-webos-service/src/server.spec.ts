import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
    createServer,
    type IncomingMessage,
    type ServerResponse,
} from 'node:http';
import type { Server } from 'node:http';
import { PassThrough } from 'node:stream';
import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces/provider-gateway';
import { createProviderService } from './server';
import {
    UpstreamError,
    UpstreamFetch,
    UpstreamOpen,
    UpstreamOptions,
} from './upstream';

const TOKEN = 'synthetic-service-token';
const auth = { Authorization: `Bearer ${TOKEN}` };
interface Call {
    readonly url: string;
    readonly options: UpstreamOptions;
}

async function start(
    t: { after(fn: () => void): void },
    reply: (url: string) => unknown = () => ({ ok: true }),
    service: { maxBytes?: number; real?: boolean } = {}
) {
    const calls: Call[] = [];
    const upstream: UpstreamFetch = async (url, options) => {
        calls.push({ url, options });
        const value = reply(url);
        if (value instanceof Error) throw value;
        if (value instanceof Promise) await value;
        return {
            status: 200,
            body: Buffer.from(
                typeof value === 'string' ? value : JSON.stringify(value)
            ),
            finalUrl: url,
        };
    };
    const open: UpstreamOpen = async (url, options) => {
        const response = await upstream(url, options);
        const body = new PassThrough();
        body.end(response.body);
        return { status: response.status, body, finalUrl: response.finalUrl };
    };
    const server: Server = createProviderService({
        token: TOKEN,
        ...(service.real ? {} : { fetch: upstream, open }),
        maxBytes: service.maxBytes,
        guid: (() => {
            let next = 0;
            return () => `id-${++next}`;
        })(),
        now: () => new Date('2026-01-02T03:04:05.000Z'),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const register = async (url: string) => {
        const response = await fetch(`${base}/provider-targets`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
        });
        return ((await response.json()) as { targetId: string }).targetId;
    };
    const get = async (route: string, query: Record<string, string>) => {
        const response = await fetch(
            `${base}/${route}?${new URLSearchParams(query)}`,
            { headers: auth }
        );
        return { status: response.status, body: await response.json() };
    };
    return { base, calls, register, get };
}

/** A local provider for the routes that read real provider streams. */
async function provider(
    t: { after(fn: () => void): void },
    handler: (req: IncomingMessage, res: ServerResponse) => void
) {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
}

interface PlaylistDocument {
    readonly title: string;
    readonly importDate: string;
    readonly userAgent?: string;
    readonly playlist: { readonly items: { name: string; id: string }[] };
}

test('every route except the CORS preflight requires the service token', async (t) => {
    const { base } = await start(t);
    const preflight = await fetch(`${base}/xtream`, {
        method: 'OPTIONS',
        headers: { 'Access-Control-Request-Private-Network': 'true' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.match(
        preflight.headers.get('access-control-allow-headers') ?? '',
        /Authorization/
    );
    assert.equal(
        preflight.headers.get('access-control-allow-private-network'),
        'true'
    );
    const refused: Record<string, string>[] = [
        {},
        { Authorization: 'Bearer wrong' },
        { Authorization: `Bearer ${'x'.repeat(TOKEN.length)}` },
    ];
    for (const headers of refused) {
        const response = await fetch(`${base}/health`, { headers });
        assert.equal(response.status, 401);
    }
    const health = await fetch(`${base}/health`, { headers: auth });
    assert.equal(health.status, 200);
});

test('target registration accepts HTTP(S) provider URLs without embedded login details', async (t) => {
    const { base, register, get } = await start(t);
    const post = (body: string) =>
        fetch(`${base}/provider-targets`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body,
        });
    for (const body of [
        '{}',
        '{bad',
        JSON.stringify({ url: 'ftp://provider.example/list' }),
        JSON.stringify({ url: 'http://user:secret@provider.example/' }),
        JSON.stringify({ url: 'not a url' }),
    ])
        assert.equal((await post(body)).status, 400);
    assert.equal(
        (await post(JSON.stringify({ url: 'x'.repeat(17 * 1024) }))).status,
        413
    );
    assert.match(await register('http://provider.example/'), /^[0-9a-f]{32}$/);
    assert.deepEqual(await get('xtream', {}), {
        status: 400,
        body: { message: 'Missing targetId', status: 400 },
    });
    assert.deepEqual(await get('xtream', { targetId: 'restarted' }), {
        status: 404,
        body: {
            message: 'Provider target not found',
            status: 404,
            code: 'PROVIDER_TARGET_NOT_FOUND',
        },
    });
});

test('Xtream requests carry only provider parameters and answer with action and payload', async (t) => {
    const service = await start(t, () => ({ user_info: { auth: 1 } }));
    const reply = await service.get('xtream', {
        targetId: await service.register('http://provider.example/base/'),
        username: 'u /',
        password: 'p&',
        action: 'get_vod_info',
        vod_id: '7',
        connectionTest: 'false',
        userAgent: ' SyntheticAgent ',
    });
    assert.deepEqual(reply, {
        status: 200,
        body: { action: 'get_vod_info', payload: { user_info: { auth: 1 } } },
    });
    const sent = new URL(service.calls[0].url);
    assert.equal(
        sent.origin + sent.pathname,
        'http://provider.example/base/player_api.php'
    );
    assert.deepEqual([...sent.searchParams.keys()].sort(), [
        'action',
        'password',
        'username',
        'vod_id',
    ]);
    assert.equal(sent.searchParams.get('password'), 'p&');
    assert.deepEqual(service.calls[0].options.headers, {
        'User-Agent': 'SyntheticAgent',
    });
    // Without an override, the IPTV player identity Electron sends as well.
    await service.get('xtream', {
        targetId: await service.register('http://provider.example/base/'),
        action: 'get_live_categories',
    });
    assert.deepEqual(service.calls[1].options.headers, {
        'User-Agent': XTREAM_CLIENT_USER_AGENT,
    });
});

test('Stalker identity travels in headers only, and failures answer HTTP 200 with the failure', async (t) => {
    let fail = false;
    const service = await start(t, () =>
        fail ? new UpstreamError('Forbidden', 403) : { js: { token: 'next' } }
    );
    const targetId = await service.register(
        'http://portal.example/stalker_portal/server/load.php'
    );
    const identity = {
        targetId,
        macAddress: '00:1A:79:00:00:01',
        token: 'synthetic-token',
        serialNumber: 'SYNTHETIC0001',
        skipConnectionGuard: 'true',
    };
    const genres = await service.get('stalker', {
        ...identity,
        type: 'itv',
        action: 'get_genres',
    });
    assert.deepEqual(genres.body, {
        action: 'get_genres',
        payload: { js: { token: 'next' } },
    });
    const [call] = service.calls;
    assert.doesNotMatch(
        call.url,
        /macAddress|synthetic-token|SYNTHETIC0001|skipConnectionGuard|targetId/
    );
    assert.match(call.options.headers?.['Cookie'] ?? '', /mac=/);
    assert.equal(
        call.options.headers?.['Authorization'],
        'Bearer synthetic-token'
    );
    assert.equal(call.options.timeoutMs, 15_000);
    await service.get('stalker', {
        ...identity,
        type: 'itv',
        action: 'create_link',
    });
    assert.equal(service.calls[1].options.timeoutMs, 30_000);
    await service.get('stalker', {
        targetId,
        token: 'candidate',
        type: 'stb',
        action: 'handshake',
    });
    assert.match(service.calls[2].url, /token=candidate/);
    assert.equal(service.calls[2].options.headers?.['Cookie'], undefined);
    fail = true;
    assert.deepEqual(
        await service.get('stalker', { ...identity, action: 'get_profile' }),
        { status: 200, body: { status: 403, message: 'Forbidden' } }
    );
});

test('Stalker JSON is relayed as sent; discovery probes drop a marker the portal sends itself', async (t) => {
    const target = await provider(t, (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
            '{"stalkerPortalPage":"http://elsewhere.example/c/", "js":{"data":[1, 2]}}'
        );
    });
    const service = await start(t, undefined, { real: true });
    const query = async (extra: Record<string, string> = {}) =>
        new URLSearchParams({
            targetId: await service.register(target),
            type: 'itv',
            action: 'get_epg_info',
            macAddress: '00:1A:79:00:00:01',
            ...extra,
        });
    const guide = await fetch(`${service.base}/stalker?${await query()}`, {
        headers: auth,
    });
    assert.equal(
        await guide.text(),
        '{"action":"get_epg_info","payload":{"stalkerPortalPage":"http://elsewhere.example/c/", "js":{"data":[1, 2]}}}'
    );
    const probe = await fetch(
        `${service.base}/stalker?${await query({ skipConnectionGuard: 'true' })}`,
        { headers: auth }
    );
    assert.deepEqual(await probe.json(), {
        action: 'get_epg_info',
        payload: { js: { data: [1, 2] } },
    });
});

test('a provider page too large to parse answers 413 and stops its download', async (t) => {
    let closed: Promise<unknown> | undefined;
    const target = await provider(t, (_req, res) => {
        closed = once(res, 'close');
        res.writeHead(200, { 'Content-Type': 'text/html' });
        // The page never ends: only the service can close this download.
        res.write(`<html>${'x'.repeat(5 * 1024 * 1024)}`);
    });
    const service = await start(t, undefined, { real: true });
    const targetId = await service.register(target);
    // Not the list size limit: no list setting would let this page through.
    assert.deepEqual(await service.get('xtream', { targetId, action: 'x' }), {
        status: 200,
        body: {
            message: 'Provider page exceeds the size this service parses',
            status: 413,
            code: 'PROVIDER_PAGE_TOO_LARGE',
        },
    });
    await closed;
});

test('playlist parsing returns the backend playlist document and keeps failure status', async (t) => {
    let fail = false;
    const service = await start(t, () =>
        fail
            ? new UpstreamError('Not Found', 404)
            : '#EXTM3U\n#EXTINF:-1 group-title="News",Synthetic News\nhttp://media.example/news.m3u8\n'
    );
    const targetId = await service.register(
        'http://provider.example/lists/tv.m3u'
    );
    const parsed = await service.get('parse', {
        targetId,
        keepAlive: '1',
        userAgent: 'SyntheticAgent',
    });
    assert.equal(parsed.status, 200);
    const document = parsed.body as PlaylistDocument;
    assert.equal(document.title, 'tv.m3u');
    assert.equal(document.importDate, '2026-01-02T03:04:05.000Z');
    assert.equal(document.userAgent, 'SyntheticAgent');
    assert.equal(document.playlist.items[0].name, 'Synthetic News');
    assert.equal(document.playlist.items[0].id, 'id-2');
    assert.deepEqual(service.calls[0].options.headers, {
        'User-Agent': 'SyntheticAgent',
    });
    assert.equal(service.calls[0].options.timeoutMs, 120_000);
    fail = true;
    assert.deepEqual(await service.get('parse', { targetId }), {
        status: 404,
        body: { status: 404, message: 'Not Found' },
    });
});

test('Xtream JSON reaches the TV byte for byte while the provider is still sending', async (t) => {
    let finishedBy: 'reader' | 'timeout' | undefined;
    let finish = () => undefined as void;
    const finished = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const finishAs = (who: 'reader' | 'timeout') => {
        finishedBy ??= who;
        finish();
    };
    const target = await provider(t, (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('\uFEFF\n[{"rating":7.0,"name":"\\u00e9"},');
        const fallback = setTimeout(() => finishAs('timeout'), 2000);
        void finished.then(() => {
            clearTimeout(fallback);
            res.end('{"added":1e1}]');
        });
    });
    const service = await start(t, undefined, { real: true });
    const query = new URLSearchParams({
        targetId: await service.register(target),
        action: 'get_vod_streams',
    });
    const response = await fetch(`${service.base}/xtream?${query}`, {
        headers: auth,
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.includes('7.0')) finishAs('reader');
    }
    assert.equal(finishedBy, 'reader', 'the first part arrived early');
    assert.equal(
        text,
        '{"action":"get_vod_streams","payload":\n[{"rating":7.0,"name":"\\u00e9"},{"added":1e1}]}'
    );
    assert.deepEqual(JSON.parse(text).payload, [
        { rating: 7, name: 'é' },
        { added: 10 },
    ]);
});

test('Xtream bodies that are not a JSON object or array are parsed as before', async (t) => {
    const bodies: Record<string, string> = {
        page: '<html>busy</html>',
        scalar: ' null',
        empty: '',
        marked: '\uFEFF{"a":1}',
    };
    const service = await start(
        t,
        (url) => bodies[new URL(url).searchParams.get('action') ?? '']
    );
    const targetId = await service.register('http://provider.example/');
    const reply = async (action: string) =>
        (await service.get('xtream', { targetId, action })).body;
    assert.deepEqual(await reply('page'), {
        action: 'page',
        payload: '<html>busy</html>',
    });
    assert.deepEqual(await reply('scalar'), {
        action: 'scalar',
        payload: null,
    });
    assert.deepEqual(await reply('empty'), { action: 'empty', payload: '' });
    assert.deepEqual(await reply('marked'), {
        action: 'marked',
        payload: { a: 1 },
    });
});

test('a provider failure after the Xtream relay started ends the reply early', async (t) => {
    const target = await provider(t, (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url?.includes('action=dropped')) {
            res.write('[{"stream_id":1},');
            setTimeout(() => res.socket?.destroy(), 50);
        } else res.end(`[${'{"stream_id":1},'.repeat(64)}{"stream_id":2}]`);
    });
    const service = await start(t, undefined, { real: true, maxBytes: 512 });
    const targetId = await service.register(target);
    const cut: Record<string, unknown> = {};
    for (const action of ['dropped', 'oversized']) {
        const query = new URLSearchParams({ targetId, action });
        const response = await fetch(`${service.base}/xtream?${query}`, {
            headers: auth,
        });
        assert.equal(response.status, 200);
        await assert.rejects(response.text(), `${action} reply ends early`);
        // The app asks whether the size limit, not the provider, ended it.
        const reply = response.headers.get('x-iptvnator-reply');
        assert.ok(reply, `${action} reply is named`);
        const answer = await fetch(`${service.base}/replies/${reply}`, {
            headers: auth,
        });
        cut[action] = (
            (await answer.json()) as { cutForSize: boolean }
        ).cutForSize;
    }
    assert.deepEqual(cut, { dropped: false, oversized: true });
    const health = await fetch(`${service.base}/health`, { headers: auth });
    assert.equal(health.status, 200, 'the service keeps serving');
    const { entries } = (await (
        await fetch(`${service.base}/log`, { headers: auth })
    ).json()) as { entries: { text: string }[] };
    const texts = entries.map((entry) => entry.text).join('\n');
    assert.match(
        texts,
        /^xtream oversized: cut short at this service's size limit after /m
    );
    assert.match(texts, /^xtream dropped: the provider stopped after /m);
});

test('the log route names each provider request, its size and failure, never its address or account', async (t) => {
    const target = await provider(t, (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url?.includes('action=dropped')) {
            res.write('[{"stream_id":1},');
            setTimeout(() => res.socket?.destroy(), 50);
        } else res.end('[{"stream_id":1}]');
    });
    const service = await start(t, undefined, { real: true });
    const targetId = await service.register(target);
    for (const action of ['get_vod_streams', 'dropped']) {
        const query = new URLSearchParams({
            targetId,
            action,
            username: 'synthetic-user',
            password: 'synthetic-secret',
        });
        const response = await fetch(`${service.base}/xtream?${query}`, {
            headers: auth,
        });
        await response.text().catch(() => undefined);
    }
    assert.equal((await fetch(`${service.base}/log`)).status, 401);
    const { entries } = (await (
        await fetch(`${service.base}/log`, { headers: auth })
    ).json()) as { entries: { at: number; level: string; text: string }[] };
    const texts = entries.map((entry) => entry.text).join('\n');
    assert.match(
        texts,
        /^xtream get_vod_streams: relayed 0\.0 MB in \d+\.\d s · memory /m
    );
    assert.ok(
        entries.some(
            (entry) =>
                entry.level === 'warn' &&
                /^xtream dropped: the provider stopped after 0\.0 MB, \d+\.\d s \(ECONNRESET\)/.test(
                    entry.text
                )
        ),
        texts
    );
    const logged = JSON.stringify(entries);
    for (const secret of [
        '127.0.0.1',
        'synthetic-user',
        'synthetic-secret',
        targetId,
    ])
        assert.ok(!logged.includes(secret), `the log holds ${secret}`);
});

test('a playlist reaches the TV as its document while the provider is still sending', async (t) => {
    // "Café" is split inside its two-byte "é" across the two writes.
    const head = Buffer.concat([
        Buffer.from(
            '#EXTM3U x-tvg-url="http://guide.example/epg.xml"\n#EXTINF:-1 group-title="News",Caf'
        ),
        Buffer.from([0xc3]),
    ]);
    const tail = Buffer.concat([
        Buffer.from([0xa9]),
        Buffer.from(
            '\nhttp://media.example/cafe.m3u8\n#EXTINF:-1,Second\nhttp://media.example/2.ts\n'
        ),
    ]);
    let release = () => undefined as void;
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    const target = await provider(t, (_req, res) => {
        res.writeHead(200);
        res.write(head);
        void released.then(() => res.end(tail));
    });
    const service = await start(t, undefined, { real: true });
    const query = new URLSearchParams({
        targetId: await service.register(target),
    });
    const response = await fetch(`${service.base}/parse?${query}`, {
        headers: auth,
    });
    assert.equal(response.status, 200, 'the header decides the status');
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.includes('"items":[')) release();
    }
    const document = JSON.parse(text) as PlaylistDocument & {
        count: number;
        epgUrls: string[];
    };
    assert.equal(document.count, 2);
    assert.deepEqual(document.epgUrls, ['http://guide.example/epg.xml']);
    assert.deepEqual(
        document.playlist.items.map((item) => [item.name, item.id]),
        [
            ['Café', 'id-2'],
            ['Second', 'id-3'],
        ]
    );
});

test('a body that is not a playlist answers 502 at once and stops the download', async (t) => {
    let closed = false;
    const target = await provider(t, (req, res) => {
        req.on('close', () => {
            closed = true;
        });
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.write('<html>\n<p>busy');
    });
    const service = await start(t, undefined, { real: true });
    const targetId = await service.register(target);
    assert.deepEqual(await service.get('parse', { targetId }), {
        status: 502,
        body: { message: 'Bad Gateway', status: 502 },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(closed, true, 'the provider connection was closed');
});

test('a provider failure after the playlist reply started ends it early', async (t) => {
    const target = await provider(t, (_req, res) => {
        res.writeHead(200);
        res.write('#EXTM3U\n#EXTINF:-1,One\nhttp://media.example/1.ts\n');
        setTimeout(() => res.socket?.destroy(), 50);
    });
    const service = await start(t, undefined, { real: true });
    const query = new URLSearchParams({
        targetId: await service.register(target),
    });
    const response = await fetch(`${service.base}/parse?${query}`, {
        headers: auth,
    });
    assert.equal(response.status, 200);
    await assert.rejects(response.text(), 'the reply ends early');
    const health = await fetch(`${service.base}/health`, { headers: auth });
    assert.equal(health.status, 200, 'the service keeps serving');
});

test('a client that leaves cancels its provider request', async (t) => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    const service = await start(t, () => held);
    const targetId = await service.register('http://provider.example/');
    const leaving = new AbortController();
    const request = fetch(
        `${service.base}/xtream?${new URLSearchParams({ targetId })}`,
        { headers: auth, signal: leaving.signal }
    ).catch(() => undefined);
    while (!service.calls.length)
        await new Promise((resolve) => setTimeout(resolve, 10));
    leaving.abort();
    await request;
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(service.calls[0].options.cancel.cancelled, true);
    release();
});

test('a whole list larger than 64 MiB reaches the TV complete', async (t) => {
    const element = (i: number) =>
        `{"stream_id":${i},"name":"${'x'.repeat(200)}"}`;
    const total = 300_000;
    const target = await provider(t, (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        let i = 0;
        const write = () => {
            let open = true;
            while (open && i < total) {
                const batch: string[] = [];
                const first = i === 0;
                for (let k = 0; k < 1000 && i < total; k++)
                    batch.push(element(i++));
                open = res.write((first ? '[' : ',') + batch.join(','));
            }
            if (i < total) res.once('drain', write);
            else res.end(']');
        };
        write();
    });
    const service = await start(t, undefined, { real: true });
    const query = new URLSearchParams({
        targetId: await service.register(target),
        action: 'get_vod_streams',
    });
    const response = await fetch(`${service.base}/xtream?${query}`, {
        headers: auth,
    });
    assert.equal(response.status, 200);
    let bytes = 0;
    let tail = '';
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    for (
        let chunk = await reader.read();
        !chunk.done;
        chunk = await reader.read()
    ) {
        bytes += chunk.value.length;
        tail = (tail + Buffer.from(chunk.value).toString('latin1')).slice(-2);
    }
    assert.ok(bytes > 64 * 1024 * 1024, `${bytes} bytes`);
    assert.equal(tail, ']}', 'the reply ends with the whole list');
});

test('a playlist over 64 MiB is cut short, since the TV parses its larger document whole', async (t) => {
    // Comment lines add no entries, so the document stays small while the playlist grows.
    const line = `#${'x'.repeat(1024 * 1024 - 2)}\n`;
    const target = await provider(t, (_req, res) => {
        res.writeHead(200);
        res.write('#EXTM3U\n');
        let sent = 0;
        const write = () => {
            while (sent < 65) {
                sent++;
                if (!res.write(line)) return void res.once('drain', write);
            }
            res.end();
        };
        write();
    });
    const service = await start(t, undefined, { real: true });
    const query = new URLSearchParams({
        targetId: await service.register(target),
    });
    const response = await fetch(`${service.base}/parse?${query}`, {
        headers: auth,
    });
    assert.equal(response.status, 200);
    await assert.rejects(response.text(), 'the playlist reply ends early');
});

test('a playlist document over the size limit is cut short, though the playlist is within it', async (t) => {
    const playlist = `#EXTM3U\n${Array.from(
        { length: 300 },
        (_, i) =>
            `#EXTINF:-1 group-title="Synthetic",Channel ${i}\nhttp://media.example/live/${i}.ts\n`
    ).join('')}`;
    const limit = 64 * 1024;
    assert.ok(Buffer.byteLength(playlist) < limit);
    const target = await provider(t, (_req, res) => {
        res.writeHead(200);
        res.end(playlist);
    });
    const service = await start(t, undefined, { real: true, maxBytes: limit });
    const query = new URLSearchParams({
        targetId: await service.register(target),
    });
    const response = await fetch(`${service.base}/parse?${query}`, {
        headers: auth,
    });
    assert.equal(response.status, 200);
    await assert.rejects(response.text(), 'its document ends early');
    const { entries } = (await (
        await fetch(`${service.base}/log`, { headers: auth })
    ).json()) as { entries: { text: string }[] };
    assert.ok(
        entries.some((entry) =>
            /^parse .*cut short at this service's size limit/.test(entry.text)
        ),
        entries.map((entry) => entry.text).join('\n')
    );
});
