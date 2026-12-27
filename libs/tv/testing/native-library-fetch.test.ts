import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    libraryFetch,
    isTransientLibraryError,
} from '@iptvnator/tv/data-access';

type Call = { uri: string; payload: Record<string, unknown> };
const backend = 'http://10.0.0.5:4334/api';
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
