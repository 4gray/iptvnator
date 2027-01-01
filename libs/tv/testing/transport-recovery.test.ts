import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    failureOf,
    ProviderRequestError,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { failureLabel, type Source } from '@iptvnator/tv/util';
const source: Source = {
    id: 'test',
    provider: 'm3u',
    name: 'Fixture',
    url: 'https://provider.invalid/list.m3u',
};

test('playlists and whole Xtream catalog lists wait through the download budget', async (t) => {
    const timeout = t.mock.method(globalThis, 'setTimeout');
    const keepAlive: Array<string | null> = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        keepAlive.push(new URL(url).searchParams.get('keepAlive'));
        return {
            ok: true,
            json: async () =>
                url.endsWith('/provider-targets')
                    ? { targetId: 'synthetic-target' }
                    : { playlist: { items: [] } },
        };
    });
    const transport = new ProviderTransport('https://backend.invalid');
    const signal = new AbortController().signal;
    await transport.request(source, 'parse', {}, signal);
    await transport.request(source, 'xtream', {}, signal);
    for (const action of [
        'get_vod_streams',
        'get_series',
        'get_live_streams',
        'get_vod_categories',
    ])
        await transport.request(source, 'xtream', { action }, signal);
    assert.deepEqual(
        timeout.mock.calls.map((call) => call.arguments[1]),
        [35_000, 310_000, 35_000, 310_000, 310_000, 310_000, 35_000]
    );
    assert.deepEqual(keepAlive, [null, '1', null, null, null, null, null]);
});

test('backend restart repairs a missing registered target once without changing source credentials', async (t) => {
    let registrations = 0;
    let restarted = false;
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        calls.push(url);
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: String(++registrations) });
        if (restarted && new URL(url).searchParams.get('targetId') === '1')
            return Response.json(
                { message: 'Provider target not found' },
                { status: 404 }
            );
        return Response.json({ playlist: { items: [] } });
    });
    const transport = new ProviderTransport('https://backend.invalid');
    await transport.request(source, 'parse', {}, new AbortController().signal);
    restarted = true;
    await transport.request(source, 'parse', {}, new AbortController().signal);
    assert.equal(registrations, 2);
    assert.equal(calls.length, 5);
    assert(calls.at(-1)?.includes('targetId=2'));
});

test('upstream errors and authentication failures never trigger target repair; missing APIs are bounded', async (t) => {
    for (const status of [401, 403, 404, 502]) {
        let registrations = 0;
        t.mock.method(globalThis, 'fetch', async (url: string) => {
            if (url.endsWith('/provider-targets'))
                return Response.json({ targetId: String(++registrations) });
            return Response.json({}, { status });
        });
        const transport = new ProviderTransport('https://backend.invalid');
        await assert.rejects(
            transport.request(source, 'parse', {}, new AbortController().signal)
        );
        assert.equal(registrations, 1);
        t.mock.restoreAll();
    }
    let registrations = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: String(++registrations) });
        return Response.json({ type: 'ERROR', status: 404 });
    });
    await assert.rejects(
        new ProviderTransport('https://backend.invalid').request(
            source,
            'parse',
            {},
            new AbortController().signal
        )
    );
    assert.equal(registrations, 1);
});

test('a repeatedly missing registered target stops after one repair', async (t) => {
    let registrations = 0;
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: String(++registrations) });
        return Response.json(
            { message: 'Provider target not found' },
            { status: 404 }
        );
    });
    await assert.rejects(
        new ProviderTransport('https://backend.invalid').request(
            source,
            'parse',
            {},
            new AbortController().signal
        )
    );
    assert.equal(registrations, 2);
});

test('a reply that breaks off, is no JSON or exceeds a size limit is named as such, not as a provider error', async (t) => {
    const tooLarge = {
        message: 'Provider response exceeds the configured size limit',
        status: 413,
        code: 'PROVIDER_RESPONSE_TOO_LARGE',
    };
    // The body breaks off after its first bytes, as a cut relay does.
    const broken = (headers?: Record<string, string>) =>
        new Response(
            new ReadableStream({
                pull(controller) {
                    controller.enqueue(
                        new TextEncoder().encode('{"payload":[{"stream_id":1},')
                    );
                    controller.error(new TypeError('terminated'));
                },
            }),
            { headers }
        );
    const replies: Record<string, () => Response> = {
        get_vod_streams: () => broken(),
        // The TV service names its relays and says which its size limit cut.
        get_short_epg: () => broken({ 'X-Iptvnator-Reply': 'cut-reply' }),
        get_series_info: () => broken({ 'X-Iptvnator-Reply': 'dropped-reply' }),
        // A complete page from something between the TV and its gateway.
        get_live_streams: () => new Response('<html>Sign in</html>'),
        get_series: () => Response.json(tooLarge),
        get_vod_categories: () => Response.json(tooLarge, { status: 413 }),
        // The TV service's limit for a page that is no list.
        get_live_categories: () =>
            Response.json({
                message: 'Provider page exceeds the size this service parses',
                status: 413,
                code: 'PROVIDER_PAGE_TOO_LARGE',
            }),
    };
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: 'synthetic-target' });
        if (url.includes('/replies/'))
            return Response.json({ cutForSize: url.endsWith('/cut-reply') });
        return replies[new URL(url).searchParams.get('action') ?? '']();
    });
    const transport = new ProviderTransport('https://backend.invalid');
    const failure = async (action: string) => {
        const error = await transport
            .request(source, 'xtream', { action }, new AbortController().signal)
            .then(
                () => undefined,
                (reason: unknown) => reason
            );
        assert(error instanceof ProviderRequestError);
        return failureLabel(failureOf(error, 0));
    };
    assert.equal(await failure('get_vod_streams'), 'reply was cut short');
    assert.equal(await failure('get_short_epg'), 'list is too large');
    assert.equal(await failure('get_series_info'), 'reply was cut short');
    assert.equal(await failure('get_live_streams'), 'source sent no list');
    assert.equal(await failure('get_series'), 'list is too large');
    assert.equal(await failure('get_vod_categories'), 'list is too large');
    assert.equal(await failure('get_live_categories'), 'provider error 413');
});

test('a cancellation while asking about a cut reply stays a cancellation', async (t) => {
    const leaving = new AbortController();
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: 'synthetic-target' });
        if (url.includes('/replies/')) {
            // The viewer leaves while the service is asked.
            leaving.abort();
            return Response.json({ cutForSize: true });
        }
        return new Response(
            new ReadableStream({
                pull(controller) {
                    controller.error(new TypeError('terminated'));
                },
            }),
            { headers: { 'X-Iptvnator-Reply': 'cut-reply' } }
        );
    });
    await assert.rejects(
        new ProviderTransport('https://backend.invalid').request(
            source,
            'xtream',
            { action: 'get_vod_streams' },
            leaving.signal
        ),
        (error: unknown) => (error as Error).name === 'AbortError'
    );
});
