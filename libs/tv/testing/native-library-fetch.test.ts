import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyActivityState } from '@iptvnator/shared/interfaces/activity-sync';
import {
    createActivityReadConsent,
    isTransientLibraryError,
    libraryFetch,
    TvActivityWriter,
} from '@iptvnator/tv/data-access';
import { initialData } from '@iptvnator/tv/util';

type Call = { uri: string; payload: Record<string, unknown> };
const backend = 'https://library.example.test/api';
const instanceId = 'synthetic-instance';
const requestUri = 'luna://com.iptvnator.tv.synthetic.service/libraryRequest';
const replyUri = 'luna://com.iptvnator.tv.synthetic.service/libraryReply';

function mockNative(respond: (call: Call) => Record<string, unknown>) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalFetch = globalThis.fetch;
    const calls: Call[] = [];
    class Bridge {
        onservicecallback?: (text: string) => void;
        call(uri: string, text: string) {
            const call = { uri, payload: JSON.parse(text) };
            calls.push(call);
            const reply = respond(call);
            queueMicrotask(() =>
                this.onservicecallback?.(JSON.stringify(reply))
            );
        }
        cancel() {
            // The synthetic one-shot bridge has no pending OS operation.
        }
    }
    const host = {
        __IPTVNATOR_LEGACY_FETCH__: true,
        location: { protocol: 'file:' },
        PalmServiceBridge: Bridge,
        PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
    };
    Object.defineProperty(globalThis, 'window', {
        value: host,
        configurable: true,
    });
    globalThis.fetch = async () => {
        throw new Error('Unexpected browser fetch');
    };
    return {
        calls,
        host,
        restore() {
            globalThis.fetch = originalFetch;
            if (descriptor)
                Object.defineProperty(globalThis, 'window', descriptor);
            else Reflect.deleteProperty(globalThis, 'window');
        },
    };
}

test('native library request forwards only typed inputs and modern fetch is unchanged', async () => {
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 201,
        body: '{"ok":true}',
        headers: { etag: '"synthetic-etag"', ignored: 'ignored' },
    }));
    const init: RequestInit = {
        method: 'POST',
        body: '{"fixture":true}',
        headers: {
            Authorization: 'Bearer synthetic-device-token',
            'If-Match': '"expected"',
            'x-iptvnator-instance-id': instanceId,
            'x-not-allowed': 'ignored',
        },
    };
    try {
        const path = '/v1/favorites/operations';
        const result = await libraryFetch(backend, path, instanceId, init);
        assert.equal(result.status, 201);
        assert.deepEqual(await result.json(), { ok: true });
        assert.equal(result.headers.get('etag'), '"synthetic-etag"');
        assert.equal(result.headers.get('ignored'), null);
        assert.deepEqual(fixture.calls, [
            {
                uri: requestUri,
                payload: {
                    backend,
                    path,
                    method: 'POST',
                    instanceId,
                    token: 'synthetic-device-token',
                    body: '{"fixture":true}',
                    ifMatch: '"expected"',
                },
            },
        ]);
        fixture.host.__IPTVNATOR_LEGACY_FETCH__ = false;
        globalThis.fetch = async (url, options) => {
            assert.equal(url, backend + path);
            assert.equal(options, init);
            return new Response('{"modern":true}');
        };
        assert.deepEqual(
            await (await libraryFetch(backend, path, instanceId, init)).json(),
            { modern: true }
        );
        assert.equal(fixture.calls.length, 1);
    } finally {
        fixture.restore();
    }
});

for (const secure of [false, true])
    test(`legacy webOS reads and writes individual playback progress through Luna (${secure ? 'Cloudflare Access' : 'direct'})`, async (t) => {
        const data = initialData();
        const context = {
            localId: 'local-source',
            sourceId: 'linked-source',
            sourceIncarnation: 'synthetic-incarnation',
        };
        const token = 'synthetic-device-token';
        const deviceKey = 'd'.repeat(43);
        const accessToken = 'synthetic-access-token';
        data.library = {
            url: backend,
            instanceId,
            ...(secure
                ? {
                      token: '',
                      access: {
                          origin: new URL(backend).origin,
                          instanceId,
                          deviceKey,
                          provider: 'https://library.example.test/oauth/token',
                          clientId: 'synthetic-client',
                          accessToken,
                          refreshToken: 'synthetic-refresh',
                          expiresAt: Date.now() + 500000,
                      },
                  }
                : { token }),
            lastSync: 0,
            originals: {},
        };
        data.sources = [
            {
                id: context.localId,
                libraryId: context.sourceId,
                name: 'Synthetic source',
                provider: 'xtream',
                url: 'https://source.example.test/',
                username: 'synthetic-user',
                password: 'synthetic-password',
            },
        ];
        data.activityDeviceId = 'synthetic-tv';
        data.activityReadConsent = {
            ...createActivityReadConsent(data, true),
            contexts: [context],
        };
        const address = {
            instanceId,
            scope: 'shared',
            sourceId: context.sourceId,
            sourceIncarnation: context.sourceIncarnation,
            content: { provider: 'xtream', kind: 'vod', id: '101' },
        } as const;
        const operation = {
            operationId: 'synthetic-reset',
            deviceId: data.activityDeviceId,
            kind: 'reset',
            expectedRevision: 0,
        } as const;
        const state = emptyActivityState();
        const receipt = { status: 'applied', state: { ...state, revision: 1 } };
        const fixture = mockNative(({ payload }) => ({
            returnValue: true,
            status: 200,
            body: JSON.stringify(
                payload.path === '/v1/activity/read' ? state : receipt
            ),
        }));
        t.after(fixture.restore);
        const writer = new TvActivityWriter({
            started: data,
            current: () => data,
            owns: () => true,
            signal: new AbortController().signal,
            status: () => undefined,
            changed: () => undefined,
            remember: () => undefined,
        });
        t.after(() => writer.dispose());
        assert.deepEqual(
            await writer.client.request({
                operation: 'activity-read',
                activity: { address },
            }),
            state
        );
        assert.deepEqual(
            await writer.client.request({
                operation: 'activity-apply',
                activity: { address, operation },
            }),
            receipt
        );
        assert.equal(fixture.calls.length, 2);
        for (const [index, call] of fixture.calls.entries()) {
            assert.equal(call.uri, requestUri);
            assert.equal(call.payload.method, 'POST');
            assert.equal(call.payload.backend, backend);
            assert.equal(call.payload.instanceId, instanceId);
            assert.equal(call.payload.token, secure ? accessToken : token);
            assert.equal(
                call.payload.deviceKey,
                secure ? deviceKey : undefined
            );
            assert.equal(
                call.payload.path,
                index ? '/v1/activity/operations' : '/v1/activity/read'
            );
            assert.deepEqual(
                JSON.parse(String(call.payload.body)),
                index ? { address, operation } : { address }
            );
        }
    });

test('native library validates credentials, identity, body and cancellation before dispatch', async () => {
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 200,
        body: '{}',
    }));
    try {
        const path = '/v1/playlists';
        await assert.rejects(
            libraryFetch(backend, path, instanceId, {
                headers: { Authorization: 'Basic invalid' },
            }),
            /Invalid native library access token/
        );
        await assert.rejects(
            libraryFetch(backend, path, instanceId, {
                headers: { 'x-iptvnator-instance-id': 'unrelated-instance' },
            }),
            /Library identity changed/
        );
        await assert.rejects(
            libraryFetch(backend, path, instanceId, {
                body: new URLSearchParams('a=b'),
            }),
            /Unsupported native library body/
        );
        const controller = new AbortController();
        controller.abort();
        await assert.rejects(
            libraryFetch(backend, path, instanceId, {
                signal: controller.signal,
            }),
            { name: 'AbortError' }
        );
        assert.deepEqual(fixture.calls, []);
    } finally {
        fixture.restore();
    }
});

test('native library verifies ordered private chunks and discards an interrupted reply', async () => {
    const id = 'a'.repeat(48);
    const body = '{"synthetic":true}';
    let interrupt = false;
    const fixture = mockNative(({ uri, payload }) => {
        if (uri === requestUri)
            return {
                returnValue: true,
                status: 200,
                reply: { id, length: body.length },
            };
        assert.equal(uri, replyUri);
        if (payload.discard) return { returnValue: true };
        assert.equal(payload.id, id);
        const offset = Number(payload.offset);
        const text = body.slice(offset, offset + 5);
        return {
            returnValue: true,
            body: interrupt && offset === 5 ? '' : text,
            done: offset + text.length === body.length,
        };
    });
    try {
        const url = '/v1/playlists';
        assert.equal(
            await (await libraryFetch(backend, url, instanceId)).text(),
            body
        );
        assert.deepEqual(
            fixture.calls.slice(1).map((call) => call.payload.offset),
            [0, 5, 10, 15]
        );
        interrupt = true;
        await assert.rejects(
            libraryFetch(backend, url, instanceId),
            /Native library reply interrupted/
        );
        assert.deepEqual(fixture.calls.at(-1), {
            uri: replyUri,
            payload: { id, offset: 5, discard: true },
        });
    } finally {
        fixture.restore();
    }
});

test('native library classifies only explicit transport-unavailable replies as transient', async () => {
    let reply: Record<string, unknown> = {
        returnValue: false,
        errorText: 'Network unavailable',
        transportUnavailable: true,
    };
    const fixture = mockNative(() => reply);
    try {
        await assert.rejects(
            libraryFetch(backend, '/v1/instance', instanceId),
            isTransientLibraryError
        );
        for (const rejected of [
            { returnValue: false, errorText: 'Library identity changed.' },
            { returnValue: false, errorText: 'Redirect refused.' },
            { returnValue: false, errorText: 'Invalid native library reply.' },
            { returnValue: false, transportUnavailable: true, status: 403 },
        ]) {
            reply = rejected;
            await assert.rejects(
                libraryFetch(backend, '/v1/instance', instanceId),
                (error: unknown) => !isTransientLibraryError(error)
            );
        }
    } finally {
        fixture.restore();
    }
});

test('only exact outstanding opted-in native preflights share a reply and cancellation', async () => {
    let revision = 0;
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 200,
        body: JSON.stringify({ revision: ++revision }),
        headers: { etag: '"synthetic-etag"' },
    }));
    const path = '/v1/playlists/synthetic';
    const get = (token: string, signal?: AbortSignal, coalesceRead = true) =>
        libraryFetch(backend, path, instanceId, {
            headers: { Authorization: 'Bearer ' + token },
            signal,
            coalesceRead,
        });
    try {
        const cancelled = new AbortController();
        const abandoned = get('owner', cancelled.signal);
        const same = get('owner');
        const peer = get('owner');
        const different = get('different-owner');
        cancelled.abort();
        await assert.rejects(abandoned, { name: 'AbortError' });
        const [first, second, third] = await Promise.all([
            same,
            peer,
            different,
        ]);
        assert.deepEqual(await first.json(), await second.json());
        assert.notEqual(await third.text(), '{"revision":1}');
        assert.equal(first.headers.get('etag'), '"synthetic-etag"');
        assert.equal(fixture.calls.length, 2);
        await get('owner');
        assert.equal(fixture.calls.length, 3);
        // Postcondition reads do not join preflight work.
        await Promise.all([get('owner'), get('owner', undefined, false)]);
        assert.equal(fixture.calls.length, 5);
    } finally {
        fixture.restore();
    }
});
test('preflight sharing never crosses source, device, deadline or conditional/personal requests', async () => {
    const fixture = mockNative(() => ({
        returnValue: true,
        status: 200,
        body: '{}',
    }));
    const get = (
        path: string,
        headers: Record<string, string> = {},
        timeout = 15000
    ) =>
        libraryFetch(
            backend,
            path,
            instanceId,
            {
                coalesceRead: true,
                headers: {
                    Authorization: 'Bearer synthetic-owner',
                    ...headers,
                },
            },
            timeout
        );
    try {
        await Promise.all([
            get('/v1/playlists/source-a'),
            get('/v1/playlists/source-b'),
            get('/v1/playlists/source-a', {
                'x-iptvnator-device-key': 'a'.repeat(43),
            }),
            get('/v1/playlists/source-a', {}, 12000),
            get('/v1/playlists/source-a', { 'If-Match': '"synthetic"' }),
            get('/v1/playlists/source-a', { 'If-Match': '"synthetic"' }),
            get('/v1/profiles'),
            get('/v1/profiles'),
            get('/v1/activity/sources/source-a/items?scope=shared'),
            get('/v1/activity/sources/source-a/items?scope=shared'),
        ]);
        assert.equal(fixture.calls.length, 10);
    } finally {
        fixture.restore();
    }
});
