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

test('a reply that breaks off or exceeds a size limit is named as such, not as a provider error', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url.endsWith('/provider-targets'))
            return Response.json({ targetId: 'synthetic-target' });
        return new URL(url).searchParams.get('action') === 'get_series'
            ? Response.json({
                  message:
                      'Provider response exceeds the configured size limit',
                  status: 413,
                  code: 'PROVIDER_RESPONSE_TOO_LARGE',
              })
            : new Response(
                  '{"action":"get_vod_streams","payload":[{"stream_id":1},'
              );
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
    assert.equal(await failure('get_series'), 'list is too large');
});
