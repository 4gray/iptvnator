import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createProvider,
    createProviderGateway,
    DEVICE_SERVICE_UNAVAILABLE,
    DeviceServiceTransport,
    DirectProviderTransport,
    localNetwork,
    providerGatewayMode,
    ProviderRequestError,
    ProviderTransport,
    ProviderUnavailableError,
    STALKER_NEEDS_SERVER,
    webOsDeviceServiceUri,
    WebOsDeviceService,
} from '@iptvnator/tv/data-access';
import { PROVIDER_GATEWAY_TOKEN_REJECTED } from '@iptvnator/shared/interfaces/provider-gateway';
import type { Source } from '@iptvnator/tv/util';

const xtream: Source = {
    id: 'x',
    provider: 'xtream',
    name: 'Synthetic Xtream',
    url: 'http://provider.example/base/',
    username: 'u /',
    password: 'p&',
};
const playlist: Source = {
    id: 'm',
    provider: 'm3u',
    name: 'Synthetic playlist',
    url: 'http://provider.example/lists/tv.m3u',
};
const stalker: Source = {
    id: 's',
    provider: 'stalker',
    name: 'Synthetic portal',
    url: 'http://portal.example/stalker_portal/c/',
    macAddress: '00:1A:79:00:00:01',
};
const signal = () => new AbortController().signal;

/** Stand-in for webOS PalmServiceBridge; replies are scripted per call. */
function installBridge(
    t: { after(fn: () => void): void },
    reply: (uri: string, call: number) => unknown[]
) {
    const calls: { uri: string; params: unknown; cancelled: boolean }[] = [];
    class Bridge {
        onservicecallback: (text: string) => void = () => undefined;
        private record?: (typeof calls)[number];
        call(uri: string, args: string) {
            this.record = { uri, params: JSON.parse(args), cancelled: false };
            calls.push(this.record);
            const replies = reply(uri, calls.length);
            setTimeout(() =>
                replies.forEach((value) =>
                    this.onservicecallback(JSON.stringify(value))
                )
            );
        }
        cancel() {
            if (this.record) this.record.cancelled = true;
        }
    }
    const scope = globalThis as { window?: unknown };
    scope.window = { PalmServiceBridge: Bridge };
    t.after(() => delete scope.window);
    return calls;
}

test('the configured server wins; otherwise the device service or direct requests are used', (t) => {
    const server = { backend: 'http://home.example:3333', backendToken: 't' };
    const none = { backend: '', backendToken: '' };
    assert.equal(providerGatewayMode(server), 'server');
    assert(createProviderGateway(server) instanceof ProviderTransport);
    assert.equal(providerGatewayMode(none), 'direct');
    assert(createProviderGateway(none) instanceof DirectProviderTransport);
    installBridge(t, () => []);
    assert.equal(providerGatewayMode(server), 'server');
    assert.equal(providerGatewayMode(none), 'device');
    assert(createProviderGateway(none) instanceof DeviceServiceTransport);
});

test('direct Xtream requests use the backend URL rules and return the payload', async (t) => {
    const urls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        urls.push(url);
        return new Response('\uFEFF{"user_info":{"auth":1}}');
    });
    const payload = await new DirectProviderTransport().request(
        xtream,
        'xtream',
        { action: 'get_vod_info', vod_id: 7, username: 'u /', password: 'p&' },
        signal()
    );
    assert.deepEqual(payload, { user_info: { auth: 1 } });
    const sent = new URL(urls[0]);
    assert.equal(
        `${sent.origin}${sent.pathname}`,
        'http://provider.example/base/player_api.php'
    );
    assert.equal(sent.searchParams.get('password'), 'p&');
    assert.equal(sent.searchParams.get('vod_id'), '7');
});

test('direct whole Xtream catalog lists wait through the download budget', async (t) => {
    const timeout = t.mock.method(globalThis, 'setTimeout');
    t.mock.method(globalThis, 'fetch', async () => new Response('[]'));
    const transport = new DirectProviderTransport();
    for (const action of ['get_vod_streams', 'get_vod_info'])
        await transport.request(xtream, 'xtream', { action }, signal());
    assert.deepEqual(
        timeout.mock.calls.map((call) => call.arguments[1]),
        [310_000, 35_000]
    );
});

test('direct failures are provider errors; the caller abort stays an abort', async (t) => {
    const transport = new DirectProviderTransport();
    t.mock.method(
        globalThis,
        'fetch',
        async () => new Response('denied', { status: 403 })
    );
    await assert.rejects(
        transport.request(xtream, 'xtream', {}, signal()),
        (error: unknown) =>
            error instanceof ProviderRequestError &&
            error.status === 403 &&
            error.upstream
    );
    t.mock.restoreAll();
    t.mock.method(globalThis, 'fetch', async () => {
        throw new TypeError('Failed to fetch');
    });
    await assert.rejects(
        transport.request(xtream, 'xtream', {}, signal()),
        (error: unknown) =>
            error instanceof ProviderRequestError && error.status === 502
    );
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
        transport.request(xtream, 'xtream', {}, aborted.signal),
        { name: 'AbortError' }
    );
});

test('direct playlists are parsed on the TV into the backend playlist document', async (t) => {
    t.mock.method(
        globalThis,
        'fetch',
        async () =>
            new Response(
                '#EXTM3U\n#EXTINF:-1 group-title="News",Synthetic News\nhttp://media.example/news.m3u8\n'
            )
    );
    const client = createProvider(
        playlist,
        new DirectProviderTransport(),
        async () => undefined
    );
    await client.connect(signal());
    const catalog = await client.catalog('live', '', 0, '', signal());
    assert.deepEqual(
        catalog.items.map((item) => [item.title, item.category]),
        [['Synthetic News', 'News']]
    );
});

test('Stalker without a server fails with the actionable reason instead of probing endpoints', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json({})
    );
    const client = createProvider(
        { ...stalker },
        new DirectProviderTransport(),
        async () => undefined
    );
    await assert.rejects(
        client.connect(signal()),
        (error: unknown) =>
            error instanceof ProviderUnavailableError &&
            error.message === STALKER_NEEDS_SERVER
    );
    // A simple portal saved while a server was in use sends nothing to connect.
    const saved = createProvider(
        { ...stalker, endpoint: stalker.url, full: false },
        new DirectProviderTransport(),
        async () => undefined
    );
    await assert.rejects(
        saved.connect(signal()),
        (error: unknown) =>
            error instanceof ProviderUnavailableError &&
            error.message === STALKER_NEEDS_SERVER
    );
    assert.equal(fetch.mock.callCount(), 0);
});

test('the webOS service is started once over Luna and serves backend routes with its token', async (t) => {
    const calls = installBridge(t, () => [
        { returnValue: true, protocol: 1, port: 41234, token: 'device-token' },
    ]);
    const requests: { url: string; auth?: string }[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
            requests.push({
                url,
                auth: (init?.headers as Record<string, string>)?.Authorization,
            });
            return Response.json(
                url.endsWith('/provider-targets')
                    ? { targetId: 'target' }
                    : { payload: { ok: true } }
            );
        }
    );
    const transport = new DeviceServiceTransport(new WebOsDeviceService());
    assert.deepEqual(await transport.request(xtream, 'xtream', {}, signal()), {
        ok: true,
    });
    await transport.request(xtream, 'xtream', {}, signal());
    assert.equal(calls.length, 1);
    assert.equal(
        calls[0].uri,
        'luna://com.iptvnator.tv.prototype.service/start'
    );
    assert.deepEqual(calls[0].params, { subscribe: true });
    assert.equal(calls[0].cancelled, false, 'subscription stays open');
    assert(requests.every((r) => r.url.startsWith('http://127.0.0.1:41234/')));
    assert(requests.every((r) => r.auth === 'Bearer device-token'));
});

test('a renamed package reaches its own service through the running app ID', (t) => {
    installBridge(t, () => []);
    const scope = globalThis as unknown as { window: Record<string, unknown> };
    scope.window.webOSSystem = { identifier: 'com.example.preview' };
    assert.equal(
        webOsDeviceServiceUri(),
        'luna://com.example.preview.service/start'
    );
    delete scope.window.webOSSystem;
    // Older webOS reports the app ID through PalmSystem, followed by a process ID.
    scope.window.PalmSystem = { identifier: 'com.example.legacy 1234' };
    assert.equal(
        webOsDeviceServiceUri(),
        'luna://com.example.legacy.service/start'
    );
});

test('a stopped device service is located again once; a refused start is explained', async (t) => {
    let port = 41000;
    const calls = installBridge(t, () => [
        { returnValue: true, protocol: 1, port: ++port, token: 'device-token' },
    ]);
    const hosts: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        hosts.push(new URL(url).port);
        if (new URL(url).port === '41001') throw new TypeError('refused');
        return Response.json(
            url.endsWith('/provider-targets')
                ? { targetId: 'target' }
                : { payload: 'ok' }
        );
    });
    const transport = new DeviceServiceTransport(new WebOsDeviceService());
    assert.equal(await transport.request(xtream, 'xtream', {}, signal()), 'ok');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].cancelled, true, 'stale subscription closed');
    assert.deepEqual(hosts, ['41001', '41002', '41002']);

    installBridge(t, () => [{ returnValue: false, errorText: 'not found' }]);
    await assert.rejects(
        new DeviceServiceTransport(new WebOsDeviceService()).request(
            xtream,
            'xtream',
            {},
            signal()
        ),
        (error: unknown) =>
            error instanceof ProviderUnavailableError &&
            error.message === DEVICE_SERVICE_UNAVAILABLE
    );
});

test('concurrent failures of a stopped service share one replacement', async (t) => {
    let port = 43000;
    const calls = installBridge(t, () => [
        { returnValue: true, protocol: 1, port: ++port, token: 'device-token' },
    ]);
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (new URL(url).port === '43001') throw new TypeError('refused');
        return Response.json(
            url.endsWith('/provider-targets')
                ? { targetId: 'target' }
                : { payload: 'ok' }
        );
    });
    const transport = new DeviceServiceTransport(new WebOsDeviceService());
    assert.deepEqual(
        await Promise.all([
            transport.request(xtream, 'xtream', {}, signal()),
            transport.request(xtream, 'xtream', {}, signal()),
        ]),
        ['ok', 'ok']
    );
    assert.equal(calls.length, 2, 'one replacement start');
    assert.equal(calls[1].cancelled, false, 'the replacement stays open');
});

test('only a refused service token or an unreachable service is located again', async (t) => {
    let port = 44000;
    const calls = installBridge(t, () => [
        { returnValue: true, protocol: 1, port: ++port, token: `t${port}` },
    ]);
    let answer = () => Response.json({ payload: 'ok' });
    const fetched: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        fetched.push(new URL(url).pathname);
        return url.endsWith('/provider-targets')
            ? Response.json({ targetId: 'target' })
            : answer();
    });
    const transport = new DeviceServiceTransport(new WebOsDeviceService());
    // The playlist route relays a provider's own 401.
    answer = () =>
        Response.json(
            { message: 'Unauthorized', status: 401 },
            { status: 401 }
        );
    await assert.rejects(
        transport.request(playlist, 'parse', {}, signal()),
        (error: unknown) =>
            error instanceof ProviderRequestError && error.status === 401
    );
    // A reply that breaks off after it started.
    answer = () =>
        new Response(
            new ReadableStream({
                start(controller) {
                    controller.enqueue(
                        new TextEncoder().encode('{"payload":[')
                    );
                    controller.error(new TypeError('network error'));
                },
            })
        );
    await assert.rejects(
        transport.request(xtream, 'xtream', {}, signal()),
        (error: unknown) =>
            error instanceof ProviderRequestError &&
            error.upstream &&
            error.status === 502
    );
    assert.equal(calls.length, 1, 'provider failures keep the service');
    assert.equal(
        fetched.filter((path) => path !== '/provider-targets').length,
        2
    );
    let restarted = true;
    answer = () => {
        if (!restarted) return Response.json({ payload: 'ok' });
        restarted = false;
        return Response.json(PROVIDER_GATEWAY_TOKEN_REJECTED, { status: 401 });
    };
    assert.equal(await transport.request(xtream, 'xtream', {}, signal()), 'ok');
    assert.equal(calls.length, 2, 'a refused token locates the service again');
});

test('a later failure reply from the subscription forgets the running service', async (t) => {
    const calls = installBridge(t, (_uri, call) => [
        { returnValue: true, protocol: 1, port: 42000 + call, token: 'x' },
        ...(call === 1 ? [{ returnValue: false, errorText: 'stopped' }] : []),
    ]);
    const locator = new WebOsDeviceService();
    const first = await locator.locate(signal());
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await locator.locate(signal());
    assert.equal(first.url, 'http://127.0.0.1:42001');
    assert.equal(second.url, 'http://127.0.0.1:42002');
    assert.equal(calls[0].cancelled, true);
});

test('network discovery reads the connected interface over Luna and tolerates no bridge', async (t) => {
    assert.equal(await localNetwork(signal()), undefined);
    const calls = installBridge(t, () => [
        {
            returnValue: true,
            wired: { state: 'disconnected' },
            wifi: {
                state: 'connected',
                ipAddress: '192.168.1.20',
                netmask: '255.255.255.0',
            },
        },
    ]);
    assert.deepEqual(await localNetwork(signal()), {
        state: 'connected',
        ipAddress: '192.168.1.20',
        netmask: '255.255.255.0',
    });
    assert.deepEqual(calls[0].params, { subscribe: false });
    assert.equal(calls[0].cancelled, true, 'one-shot call is closed');
});
