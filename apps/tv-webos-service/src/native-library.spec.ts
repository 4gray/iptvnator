import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';

const require = createRequire(
    join(resolve('apps/tv-webos-service'), 'bootstrap.cjs')
);
const {
    decodeOperation,
    registerNativeLibrary,
} = require('./native-library.cjs');
const owner = 'com.iptvnator.tv.prototype';
const base = {
    backend: 'https://synthetic.example/api',
    instanceId: 'synthetic',
    path: '/v1/playlists?view=meta',
    method: 'GET',
    token: 'paired-secret',
};

test('scoped library operation allows only existing server routes and generated headers', () => {
    const parsed = decodeOperation(base);
    assert.deepEqual(parsed.headers, {
        Accept: 'application/json',
        Authorization: 'Bearer paired-secret',
        'X-IPTVnator-Instance-Id': 'synthetic',
    });
    assert.equal(parsed.path, '/v1/playlists?view=meta');
    for (const bad of [
        { path: '/v1/instance' }, // public identity cannot carry a token
        { path: '/anything' },
        { path: '/v1/playlists?view=meta&view=meta' },
        { path: '/v1/playlists/%2Fsecret' },
        { method: 'PATCH' },
        { headers: { Authorization: 'arbitrary' } },
        { backend: 'http://public.example/api' },
    ])
        assert.throws(
            () => decodeOperation({ ...base, ...bad }),
            /Unsupported|Invalid/
        );
    assert.equal(
        decodeOperation({ ...base, path: '/v1/instance', token: undefined })
            .publicRequest,
        true
    );
    assert.throws(() =>
        decodeOperation({
            ...base,
            path: '/v1/profiles/85a3e9fd-d91b-4752-ac3d-676ec17aab23/unlock',
            method: 'POST',
            body: '{"pin":"1234","other":true}',
        })
    );
});
test('profile PIN unlock accepts Default and UUIDs only with an exact PIN body', () => {
    const unlock = {
        ...base,
        method: 'POST',
        body: '{"pin":"1234"}',
    };
    for (const id of ['default', '85a3e9fd-d91b-4752-ac3d-676ec17aab23']) {
        const path = `/v1/profiles/${id}/unlock`;
        assert.equal(decodeOperation({ ...unlock, path }).path, path);
    }
    for (const path of [
        '/v1/profiles/other/unlock',
        '/v1/profiles/Default/unlock',
        '/v1/profiles/default/unlock?scope=shared',
        '/v1/profiles/default%2Fother/unlock',
    ])
        assert.throws(
            () => decodeOperation({ ...unlock, path }),
            /Unsupported|Invalid/
        );
    const path = '/v1/profiles/default/unlock';
    for (const body of [
        '{"pin":"123"}',
        '{"pin":1234}',
        '{"pin":"1234","other":true}',
    ])
        assert.throws(
            () => decodeOperation({ ...unlock, path, body }),
            /Unsupported|Invalid/
        );
});
test('opaque source IDs keep canonical encoded route segments and reject traversal', () => {
    for (const id of ['family/news', '100% news', 'Émissions/été']) {
        const encoded = encodeURIComponent(id);
        for (const path of [
            `/v1/playlists/${encoded}`,
            `/v1/history/sources/${encoded}`,
            `/v1/favorites/sources/${encoded}/items?scope=shared`,
            `/v1/activity/sources/${encoded}/items?scope=shared`,
        ]) {
            assert.equal(decodeOperation({ ...base, path }).path, path);
        }
        const path = `/v1/playlists/${encoded}`;
        const body = JSON.stringify({ _id: id });
        assert.equal(
            decodeOperation({
                ...base,
                path,
                method: 'PUT',
                body,
                ifNoneMatch: '*',
            }).path,
            path
        );
        assert.throws(() =>
            decodeOperation({
                ...base,
                path,
                method: 'PUT',
                body: '{"_id":"different"}',
                ifNoneMatch: '*',
            })
        );
    }
    for (const id of [
        '.',
        '..',
        '../secret',
        'family/../secret',
        'family/./news',
        '/secret',
        'family//news',
        'family\\news',
        'family\u0000news',
    ]) {
        assert.throws(() =>
            decodeOperation({
                ...base,
                path: `/v1/playlists/${encodeURIComponent(id)}`,
            })
        );
    }
    for (const segment of ['family%2fnews', 'bad%', 'raw/slash', '%2E%2E']) {
        assert.throws(() =>
            decodeOperation({ ...base, path: `/v1/playlists/${segment}` })
        );
    }
});
type Handler = (message: {
    sender: string;
    payload: unknown;
    respond: (reply: { returnValue: boolean; errorText?: string }) => void;
}) => void;
test('native library sends no bearer before public instance matches and rejects foreign Luna callers', async () => {
    const methods = new Map<string, Handler>();
    const calls: Array<{ path: string; headers: Record<string, string> }> = [];
    let instance = 'replaced';
    registerNativeLibrary(
        {
            register(name: string, handler: Handler) {
                methods.set(name, handler);
            },
        },
        owner,
        (
            _target: unknown,
            path: string,
            _method: string,
            headers: Record<string, string>,
            _body: unknown,
            _max: number,
            _timeout: number,
            callback: (error: unknown, result: unknown) => void
        ) => {
            calls.push({ path, headers });
            queueMicrotask(() =>
                callback(null, {
                    status: 200,
                    headers: {},
                    body: JSON.stringify(
                        path === '/v1/instance'
                            ? {
                                  service: 'iptvnator',
                                  apiVersion: 1,
                                  storage: 'server',
                                  auth: 'token',
                                  instanceId: instance,
                              }
                            : []
                    ),
                })
            );
            return () => undefined;
        }
    );
    const handler = methods.get('libraryRequest');
    assert.ok(handler);
    const call = (sender: string, payload: unknown = base) =>
        new Promise<{ returnValue: boolean; errorText?: string }>((resolve) =>
            handler({ sender, payload, respond: resolve })
        );
    assert.equal((await call('com.foreign')).returnValue, false);
    assert.equal(calls.length, 0);
    assert.equal((await call(owner)).returnValue, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers.Authorization, undefined);
    instance = 'synthetic';
    assert.equal((await call(owner)).returnValue, true);
    assert.equal(calls.length, 3);
    assert.equal(calls[1].headers.Authorization, undefined);
    assert.equal(calls[2].headers.Authorization, 'Bearer paired-secret');
    const deviceKey = 'a'.repeat(43);
    instance = 'replaced';
    assert.equal(
        (await call(owner, { ...base, deviceKey })).returnValue,
        false
    );
    assert.equal(calls[3].headers.Authorization, 'Bearer paired-secret');
    assert.equal(calls[3].headers['X-IPTVnator-Device-Key'], undefined);
    instance = 'synthetic';
    assert.equal((await call(owner, { ...base, deviceKey })).returnValue, true);
    assert.equal(calls[4].headers['X-IPTVnator-Device-Key'], undefined);
    assert.equal(calls[5].headers['X-IPTVnator-Device-Key'], deviceKey);
});

test('native Default PIN is allowed only at the exact unlock route', () => {
    const pin = {
        ...base,
        method: 'POST',
        path: '/v1/profiles/default/unlock',
        body: '{"pin":"1234"}',
    };
    assert.equal(decodeOperation(pin).path, pin.path);
    for (const path of [
        '/v1/profiles/default',
        '/v1/profiles/default/unlock/extra',
        '/v1/profiles/not-a-uuid/unlock',
    ])
        assert.throws(() => decodeOperation({ ...pin, path }));
    assert.throws(() =>
        decodeOperation({ ...pin, body: '{"pin":"1234","bypass":true}' })
    );
});

test('native metadata allows only the advertised bounded source-fenced operation and exact ETag', () => {
    const req = {
        ...base,
        path: '/v1/playlists/source/provider-meta?action=get_series_info&mediaId=42',
        ifMatch: '"revision"',
    };
    assert.equal(decodeOperation(req).headers['If-Match'], '"revision"');
    for (const patch of [
        { ifMatch: undefined },
        { path: req.path + '&password=secret' },
        { path: '/v1/playlists/source/provider-meta?action=get_account_info' },
        {
            path: '/v1/playlists/source/provider-meta?%5Bobject+Object%5D=&mediaId=123',
        },
        {
            path: '/v1/playlists/source/provider-meta?action=get_short_epg&mediaId=42&limit=999',
        },
    ])
        assert.throws(() => decodeOperation({ ...req, ...patch }));
});

test('native catalogue fence refuses downgraded capability before sending a bearer or page', async () => {
    let call: Handler | undefined;
    const paths: string[] = [];
    const capabilities = ['xtream-catalogue-v1'];
    registerNativeLibrary(
        {
            register(name: string, handler: Handler) {
                if (name === 'libraryRequest') call = handler;
            },
        },
        owner,
        (
            _target: unknown,
            path: string,
            _method: string,
            headers: Record<string, string>,
            _body: unknown,
            _max: number,
            _timeout: number,
            callback: (error: unknown, result: unknown) => void
        ) => {
            paths.push(path);
            assert.equal(
                headers.Authorization,
                path === '/v1/instance' ? undefined : 'Bearer ' + base.token
            );
            queueMicrotask(() =>
                callback(null, {
                    status: 200,
                    headers: {},
                    body: JSON.stringify({
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        auth: 'token',
                        instanceId: 'synthetic',
                        capabilities,
                    }),
                })
            );
            return () => undefined;
        }
    );
    assert.ok(call);
    const reply = await new Promise<{ returnValue: boolean }>((resolve) =>
        call!({
            sender: owner,
            payload: {
                ...base,
                path: '/v1/playlists/source/catalog?kind=movie&page=0&limit=40',
                ifMatch: '"revision"',
                requireCatalogueFence: true,
            },
            respond: resolve,
        })
    );
    assert.equal(reply.returnValue, false);
    assert.deepEqual(paths, ['/v1/instance']);
    const send = (payload: unknown) =>
        new Promise<{ returnValue: boolean }>((resolve) =>
            call!({ sender: owner, payload, respond: resolve })
        );
    for (const [path, capability] of [
        [
            '/v1/playlists/source/category-selection?section=live&scope=shared',
            'category-selection-v1',
        ],
        [
            '/v1/playlists/source/catalog?kind=live&scope=shared&categorySelectionEtag=%22selection1%22',
            'category-selection-catalogue-v1',
        ],
    ] as const) {
        const payload = {
            ...base,
            path,
            ...(path.includes('/catalog?') ? { ifMatch: '"revision"' } : {}),
        };
        paths.length = 0;
        assert.equal((await send(payload)).returnValue, false);
        assert.deepEqual(paths, ['/v1/instance']);
        capabilities.push(capability);
        assert.equal((await send(payload)).returnValue, true);
        assert.deepEqual(paths, [
            '/v1/instance',
            '/v1/instance',
            decodeOperation(payload).path,
        ]);
    }
    assert.throws(() =>
        decodeOperation({ ...base, requireCatalogueFence: true })
    );
});

test('native warm artwork allows exact bounded IDs only', () => {
    const catalog = '/v1/playlists/source/catalog?';
    const ids = encodeURIComponent('["1","2"]');
    const op = (query: string) =>
        decodeOperation({
            ...base,
            path: catalog + query,
            ifMatch: '"revision"',
        });
    assert.ok(op('kind=movie&cacheOnly=1&ids=' + ids));
    for (const query of [
        'cacheOnly=1',
        'cacheOnly=1&ids=' + ids + '&page=1',
        'cacheOnly=1&ids=' + ids + '&limit=1',
        'cacheOnly=1&ids=' + ids + '&refresh=1',
        'cacheOnly=1&ids=' + ids + '&q=search',
    ])
        assert.throws(() => op(query));
});

test('native category reads and conditional writes accept only exact scoped operations', () => {
    const category = {
        ...base,
        path: '/v1/playlists/source/category-selection?section=live&scope=shared',
        method: 'GET',
    };
    assert.equal(decodeOperation(category).method, 'GET');
    const patch = {
        ...category,
        method: 'PATCH',
        ifMatch: '"selection1"',
        body: JSON.stringify({
            sourceIncarnation: 'fixture',
            changes: [{ categoryId: '007', enabled: true }],
        }),
    };
    assert.equal(decodeOperation(patch).headers['If-Match'], '"selection1"');
    for (const bad of [
        { ...patch, ifMatch: '*' },
        { ...patch, body: '{}' },
        {
            ...patch,
            body: JSON.stringify({ sourceIncarnation: 'fixture', changes: [] }),
        },
        { ...patch, token: undefined },
        {
            ...base,
            path: '/v1/playlists/source/catalog?kind=live&scope=shared',
        },
    ])
        assert.throws(() => decodeOperation(bad));
});

test('native owning service propagates positively classified unavailable transport but not identity/auth failures', async () => {
    const methods = new Map<string, Handler>();
    let err: unknown = Object.assign(
        new Error('synthetic connection unavailable'),
        { transportUnavailable: true }
    );
    registerNativeLibrary(
        {
            register(name: string, handler: Handler) {
                methods.set(name, handler);
            },
        },
        owner,
        (
            _target: unknown,
            _path: string,
            _method: string,
            _headers: unknown,
            _body: unknown,
            _max: number,
            _timeout: number,
            callback: (error: unknown, result: unknown) => void
        ) => {
            queueMicrotask(() => callback(err, undefined));
        }
    );
    const call = (sender = owner) =>
        new Promise((resolve) =>
            methods.get('libraryRequest')!({
                sender,
                payload: base,
                respond: resolve,
            })
        );
    assert.deepEqual(await call(), {
        returnValue: false,
        errorText: 'synthetic connection unavailable',
        transportUnavailable: true,
    });
    err = new Error('Library identity changed.');
    assert.deepEqual(await call(), {
        returnValue: false,
        errorText: 'Library identity changed.',
    });
    assert.deepEqual(await call('foreign'), {
        returnValue: false,
        errorText: 'Native library caller is not the owning app.',
    });
});

test('native HTTP transport distinguishes connection refusal from security and unknown errors without networking', async () => {
    const http = require('http'),
        { EventEmitter } = require('events');
    const nativeHttp = require('./native-library-http.cjs');
    const original = http.request;
    let code = 'ECONNREFUSED';
    http.request = () => {
        const request = new EventEmitter();
        request.end = () =>
            queueMicrotask(() => request.emit('error', { code }));
        request.abort = () => undefined;
        return request;
    };
    try {
        const request = () =>
            new Promise<{ transportUnavailable?: boolean }>((resolve) => {
                nativeHttp(
                    {
                        protocol: 'http:',
                        hostname: '127.0.0.1',
                        port: 80,
                        base: '',
                    },
                    '/v1/instance',
                    'GET',
                    {},
                    undefined,
                    65536,
                    1000,
                    resolve
                );
            });
        for (const transient of [
            'ECONNREFUSED',
            'ETIMEDOUT',
            'ENETUNREACH',
            'EHOSTUNREACH',
            'EAI_AGAIN',
        ]) {
            code = transient;
            assert.equal((await request()).transportUnavailable, true);
        }
        for (const rejected of [
            'CERT_HAS_EXPIRED',
            'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
            'EUNKNOWN',
        ]) {
            code = rejected;
            assert.equal((await request()).transportUnavailable, undefined);
        }
    } finally {
        http.request = original;
    }
});

test('only the owner can discard a reply after losing an in-flight chunk', () => {
    const methods = new Map<string, Handler>();
    const store = require('./native-library-replies.cjs')(
        {
            register(name: string, handler: Handler) {
                methods.set(name, handler);
            },
        },
        owner
    );
    const handler = methods.get('libraryReply');
    if (!handler) throw new Error('Missing reply handler');
    const { id } = store('x'.repeat(65537));
    const send = (sender: string, offset: number, discard = false) => {
        let ok = false;
        handler({
            sender,
            payload: { id, offset, discard },
            respond: (reply) => {
                ok = reply.returnValue;
            },
        });
        return ok;
    };
    assert.equal(send(owner, 0), true);
    assert.equal(send(owner, 0), false);
    assert.equal(send('com.foreign', 0, true), false);
    assert.equal(send(owner, 0, true), true);
    assert.equal(send(owner, 65536), false);
});

test('companion library pins a private address for both requests and keeps its Host', async () => {
    const backend = 'http://companion.example.test:4335/library';
    const methods = new Map<string, Handler>();
    let address = '192.0.2.1';
    let lookups = 0;
    const calls: string[] = [];
    registerNativeLibrary(
        {
            register(name: string, handler: Handler) {
                methods.set(name, handler);
            },
        },
        owner,
        (
            target: { hostname: string; port: string; base: string },
            path: string,
            _method: string,
            headers: Record<string, string>,
            _body: unknown,
            _max: number,
            _timeout: number,
            callback: (error: unknown, result: unknown) => void
        ) => {
            assert.equal(target.hostname, '10.0.0.42');
            assert.equal(target.port, '4335');
            assert.equal(headers.Host, 'companion.example.test:4335');
            calls.push(target.base + path);
            queueMicrotask(() =>
                callback(null, {
                    status: 200,
                    body: JSON.stringify({
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        auth: 'token',
                        instanceId: base.instanceId,
                    }),
                })
            );
            return () => undefined;
        },
        (
            host: string,
            family: number,
            done: (error: Error | null, resolved: string) => void
        ) => {
            lookups++;
            assert.equal(host, 'companion.example.test');
            assert.equal(family, 4);
            queueMicrotask(() => done(null, address));
        }
    );
    const handler = methods.get('libraryRequest');
    assert.ok(handler);
    const call = (path = base.path) =>
        new Promise<{ returnValue: boolean }>((resolve) =>
            handler({
                sender: owner,
                payload: { ...base, backend, path },
                respond: resolve,
            })
        );
    assert.equal((await call()).returnValue, false);
    assert.deepEqual(calls, []);
    address = '10.0.0.42';
    assert.equal((await call()).returnValue, true);
    assert.equal(lookups, 2);
    assert.deepEqual(calls, [
        '/library/v1/instance',
        '/library/v1/playlists?view=meta',
    ]);
    // Opaque playlist IDs remain legal without a metadata capability.
    assert.equal((await call('/v1/playlists/provider-meta')).returnValue, true);
    assert.deepEqual(calls.slice(2), [
        '/library/v1/instance',
        '/library/v1/playlists/provider-meta',
    ]);
});

test('native library accepts companion prefixes without widening the pairing backend', () => {
    const { pairingBackend } = require('./native-pairing.cjs');
    const backend = 'https://companion.example.test/library/';
    assert.equal(decodeOperation({ ...base, backend }).target.base, '/library');
    assert.throws(() => pairingBackend(backend));
    assert.equal(
        decodeOperation({ ...base, backend: 'https://library' }).target.base,
        ''
    );
    for (const invalid of [
        'http://192.0.2.1/library',
        'https://companion.example.test/library/../api',
        'https://user@companion.example.test/library',
        'https://companion.example.test/library?query',
        'https://companion.example.test/api/library',
        'https://companion.example.test//library',
    ])
        assert.throws(() => decodeOperation({ ...base, backend: invalid }));
});

test('cancelling name resolution prevents a delayed library request', async () => {
    let calls = 0;
    let handler!: Handler;
    let cancel!: Handler;
    registerNativeLibrary(
        {
            register(name: string, start: Handler, stop: Handler) {
                if (name !== 'libraryRequest') return;
                handler = start;
                cancel = stop;
            },
        },
        owner,
        () => calls++,
        (
            _host: string,
            _family: number,
            done: (error: null, ip: string) => void
        ) => queueMicrotask(() => done(null, '10.0.0.42'))
    );
    const replies: boolean[] = [];
    const message = {
        sender: owner,
        payload: { ...base, backend: 'http://companion.example.test/api' },
        respond: (reply: { returnValue: boolean }) =>
            replies.push(reply.returnValue),
    };
    handler(message);
    cancel(message);
    await Promise.resolve();
    assert.equal(calls, 0);
    assert.deepEqual(replies, [false]);
});
