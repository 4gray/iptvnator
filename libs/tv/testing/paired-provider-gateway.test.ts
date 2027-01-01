import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
    createProviderGateway,
    DirectProviderTransport,
    providerGatewayMode,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces/provider-gateway';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'tv-source',
    libraryId: 'linked-source',
    provider: 'xtream',
    name: 'Synthetic source',
    url: 'https://provider.example/',
    username: 'synthetic-user',
    password: 'synthetic-password',
    searchBrowsing: 'server',
    userAgent: 'Synthetic/1.0',
};
const settings = {
    backend: '',
    backendToken: '',
    library: {
        url: 'https://library.example/api',
        instanceId: 'synthetic-instance',
        token: 'synthetic-token',
        originals: {},
        lastSync: 0,
    },
};
const params = {
    action: 'get_vod_info',
    vod_id: 1,
    username: source.username!,
    password: source.password!,
};
const signal = () => new AbortController().signal;
function mockLibrary(t: TestContext, fenced = false) {
    let instance = settings.library.instanceId;
    let password = source.password;
    let revision = 1;
    let afterProvider: () => void = () => undefined;
    const calls: URL[] = [];
    t.mock.method(
        globalThis,
        'fetch',
        async (input: string, init: RequestInit) => {
            const url = new URL(input);
            calls.push(url);
            const headers = new Headers(init.headers);
            assert.equal(url.origin, 'https://library.example');
            if (url.pathname.endsWith('/v1/instance')) {
                assert.equal(headers.get('authorization'), null);
                return Response.json({
                    service: 'iptvnator',
                    storage: 'server',
                    apiVersion: 1,
                    instanceId: instance,
                    auth: 'token',
                    capabilities: [
                        'xtream-catalogue-v1',
                        ...(fenced ? ['xtream-linked-provider-meta-v1'] : []),
                    ],
                });
            }
            assert.equal(
                headers.get('authorization'),
                'Bearer synthetic-token'
            );
            assert.equal(init.redirect, 'error');
            if (url.pathname.endsWith('/v1/playlists/linked-source'))
                return Response.json(
                    {
                        _id: 'linked-source',
                        title: source.name,
                        serverUrl: source.url,
                        username: source.username,
                        password,
                        userAgent: source.userAgent,
                    },
                    { headers: { ETag: `"generation-${revision}"` } }
                );
            if (url.pathname.endsWith('/provider-meta')) {
                assert.equal(
                    headers.get('if-match'),
                    `"generation-${revision}"`
                );
                assert.deepEqual(Array.from(url.searchParams.keys()), [
                    'action',
                    'mediaId',
                ]);
                const before = revision;
                afterProvider();
                if (before !== revision)
                    return new Response(null, { status: 412 });
                return Response.json({
                    action: 'get_vod_info',
                    payload: { movie_data: { stream_id: 1 } },
                });
            }
            if (url.pathname.endsWith('/provider-targets')) {
                assert.deepEqual(JSON.parse(String(init.body)), {
                    url: source.url,
                });
                return Response.json({ targetId: 'synthetic-target' });
            }
            assert.equal(url.pathname, '/api/xtream');
            assert.equal(url.searchParams.get('targetId'), 'synthetic-target');
            assert.equal(url.searchParams.get('userAgent'), source.userAgent);
            assert.equal(url.searchParams.get('username'), source.username);
            assert.equal(url.searchParams.get('password'), source.password);
            afterProvider();
            return Response.json({ payload: { movie_data: { stream_id: 1 } } });
        }
    );
    return {
        calls,
        replaceInstance: () => {
            instance = 'replacement';
        },
        changeAccount: () => {
            password = 'replacement';
            revision++;
        },
        onProvider: (callback: () => void) => {
            afterProvider = callback;
        },
        bump: () => {
            revision++;
        },
    };
}

test('server-mode linked Xtream requests reuse the paired library bearer and verify exact source ownership', async (t) => {
    const mock = mockLibrary(t);
    assert.equal(providerGatewayMode(settings, source), 'server');
    const transport = createProviderGateway(settings, source);
    assert.deepEqual(
        await transport.request(source, 'xtream', params, signal()),
        { movie_data: { stream_id: 1 } }
    );
    assert(
        mock.calls.some((url) => url.pathname.endsWith('/provider-targets'))
    );
    assert(mock.calls.some((url) => url.pathname.endsWith('/xtream')));
});

test('explicit backend wins and direct, local browsing, unlinked sources remain local', () => {
    assert(
        createProviderGateway(
            { ...settings, backend: 'https://backend.example' },
            source
        ) instanceof ProviderTransport
    );
    assert(
        createProviderGateway(settings, {
            ...source,
            searchBrowsing: 'tv',
        }) instanceof DirectProviderTransport
    );
    assert(
        createProviderGateway(settings, {
            ...source,
            libraryId: undefined,
        }) instanceof DirectProviderTransport
    );
    assert(createProviderGateway(settings) instanceof DirectProviderTransport);
});

test('replacement instance, repointed source and late generation change fail closed before publishing provider data', async (t) => {
    const mock = mockLibrary(t);
    const transport = createProviderGateway(settings, source);
    mock.onProvider(mock.bump);
    await assert.rejects(transport.request(source, 'xtream', params, signal()));
    mock.changeAccount();
    const previous = mock.calls.length;
    await assert.rejects(transport.request(source, 'xtream', params, signal()));
    assert(
        !mock.calls
            .slice(previous)
            .some((url) => url.pathname.endsWith('/xtream'))
    );
    mock.replaceInstance();
    const start = mock.calls.length;
    await assert.rejects(transport.request(source, 'xtream', params, signal()));
    assert.deepEqual(
        mock.calls.slice(start).map((url) => url.pathname),
        ['/api/v1/instance']
    );
});

test('linked gateway refuses an unrelated source or endpoint before forwarding any data', async (t) => {
    const mock = mockLibrary(t);
    const transport = createProviderGateway(settings, source);
    await assert.rejects(
        transport.request(
            { ...source, libraryId: 'other' },
            'xtream',
            params,
            signal()
        )
    );
    await assert.rejects(
        transport.request(
            source,
            'xtream',
            params,
            signal(),
            'https://other.example/'
        )
    );
    assert.equal(mock.calls.length, 0);
});

test('cancelled, unbound and credential-overridden requests never return data', async (t) => {
    const mock = mockLibrary(t);
    const transport = createProviderGateway(settings, source);
    await assert.rejects(
        createProviderGateway(
            { backend: '', backendToken: '' },
            source
        ).request(source, 'xtream', params, signal())
    );
    await assert.rejects(
        transport.request(
            source,
            'xtream',
            { ...params, password: 'other' },
            signal()
        )
    );
    await assert.rejects(
        transport.request(
            source,
            'xtream',
            { ...params, targetId: 'other' },
            signal()
        )
    );
    assert.equal(mock.calls.length, 0);
    const abort = new AbortController();
    mock.onProvider(() => abort.abort());
    await assert.rejects(
        transport.request(source, 'xtream', params, abort.signal),
        { name: 'AbortError' }
    );
    const previous = mock.calls.length;
    await assert.rejects(
        transport.request(source, 'xtream', params, abort.signal),
        { name: 'AbortError' }
    );
    assert.equal(mock.calls.length, previous);
});

test('legacy gateway sends the canonical Xtream user agent when no custom value is configured', async (t) => {
    const requests: URL[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string) => {
        requests.push(new URL(url));
        return Response.json(
            url.endsWith('/provider-targets')
                ? { targetId: 'synthetic' }
                : { payload: [] }
        );
    });
    const transport = new ProviderTransport('https://backend.example');
    await transport.request(
        { ...source, userAgent: undefined },
        'xtream',
        params,
        signal()
    );
    assert.equal(
        requests[1].searchParams.get('userAgent'),
        XTREAM_CLIENT_USER_AGENT
    );
});

test('warm browser metadata verifies a replacement instance without sending the saved token', async (t) => {
    const mock = mockLibrary(t, true);
    const transport = createProviderGateway(settings, source);
    await transport.request(source, 'xtream', params, signal());
    mock.replaceInstance();
    const start = mock.calls.length;
    await assert.rejects(transport.request(source, 'xtream', params, signal()));
    assert.deepEqual(
        mock.calls.slice(start).map((url) => url.pathname),
        ['/api/v1/instance']
    );
});

test('warm browser metadata checks identity and reuses the verified source generation', async (t) => {
    const mock = mockLibrary(t, true);
    const transport = createProviderGateway(settings, source);
    await transport.request(source, 'xtream', params, signal());
    const first = mock.calls.length;
    assert.deepEqual(
        await transport.request(source, 'xtream', params, signal()),
        { movie_data: { stream_id: 1 } }
    );
    assert.deepEqual(
        mock.calls.slice(first).map((url) => url.pathname),
        ['/api/v1/instance', '/api/v1/playlists/linked-source/provider-meta']
    );
    assert.ok(
        !mock.calls.some((url) => url.pathname.endsWith('/provider-targets'))
    );
    mock.onProvider(mock.bump);
    await assert.rejects(transport.request(source, 'xtream', params, signal()));
    mock.onProvider(() => undefined);
    await transport.request(source, 'xtream', params, signal());
    assert.ok(
        mock.calls
            .slice(first + 2)
            .some((url) => url.pathname.endsWith('/v1/playlists/linked-source'))
    );
});

test('TV library rollback keeps verified legacy requests on capable servers', async (t) => {
    const mock = mockLibrary(t, true);
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
            localStorage: {
                getItem: (key: string) =>
                    key === 'iptvnator.tv.disableLibraryReadOptimizations'
                        ? '1'
                        : null,
            },
        },
    });
    try {
        const gateway = createProviderGateway(settings, source);
        await gateway.request(source, 'xtream', params, signal());
        assert.deepEqual(
            mock.calls.map((url) => url.pathname),
            [
                '/api/v1/instance',
                '/api/v1/playlists/linked-source',
                '/api/provider-targets',
                '/api/xtream',
                '/api/v1/instance',
                '/api/v1/playlists/linked-source',
            ]
        );
    } finally {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});
