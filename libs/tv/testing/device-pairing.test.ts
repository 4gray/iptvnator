import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    completeDevicePairing,
    retryableDevicePairingFailure,
    startDevicePairing,
} from '@iptvnator/tv/data-access';

const backend = 'https://library.example.test/api';
const claimId = 'a'.repeat(43);
const claimSecret = 'b'.repeat(43);
const token = 'c'.repeat(43);
const instanceId = 'synthetic-instance';
const identity = {
    service: 'iptvnator',
    apiVersion: 1,
    storage: 'server',
    instanceId,
    auth: 'token',
};
const claimReply = () => ({
    claimId,
    claimSecret,
    confirmationCode: '123456',
    expiresAt: new Date(Date.now() + 300000).toISOString(),
    approvalUrl: 'https://library.example.test/approve-device/' + claimId,
});
const claim = () => ({
    ...claimReply(),
    backend,
    instanceId,
    expiresAt: Date.now() + 300000,
});
const signal = () => new AbortController().signal;

test('device pairing uses only the public claim in the QR and never sends browser credentials', async (t) => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
            requests.push({ url, init });
            return Response.json(
                url.endsWith('/instance')
                    ? identity
                    : url.endsWith('/start')
                      ? claimReply()
                      : { status: 'approved', token, instanceId }
            );
        }
    );
    const current = await startDevicePairing(backend, signal());
    assert.equal(current.approvalUrl, claimReply().approvalUrl);
    assert.ok(!current.approvalUrl.includes(claimSecret));
    assert.deepEqual(await completeDevicePairing(current, signal()), {
        backend,
        instanceId,
        token,
    });
    assert.equal(fetch.mock.callCount(), 3);
    assert.equal(requests[0].url, backend + '/v1/instance');
    assert.equal(requests[1].url, backend + '/v1/device-pairing/start');
    assert.equal(requests[2].url, backend + '/v1/device-pairing/complete');
    assert.deepEqual(JSON.parse(String(requests[2].init?.body)), {
        claimId,
        claimSecret,
    });
    for (const { init } of requests) {
        assert.equal(init?.redirect, 'error');
        assert.equal(init?.credentials, 'omit');
        assert.equal(init?.cache, 'no-store');
        assert.equal(new Headers(init?.headers).has('authorization'), false);
    }
});

test('LAN pairing may display a verified HTTPS approval URL from the same server without sending secrets', async (t) => {
    const lan = 'http://192.168.1.2:4333/api';
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
            requests.push({ url, init });
            return Response.json(
                url.endsWith('/instance') ? identity : claimReply()
            );
        }
    );
    const current = await startDevicePairing(lan, signal());
    assert.equal(current.approvalUrl, claimReply().approvalUrl);
    assert.equal(current.backend, lan);
    assert.deepEqual(
        requests.map((r) => r.url),
        [
            lan + '/v1/instance',
            lan + '/v1/device-pairing/start',
            backend + '/v1/instance',
        ]
    );
    const remote = requests[2].init;
    assert.ok(remote);
    assert.equal(remote.credentials, 'omit');
    assert.equal(remote.redirect, 'error');
    assert.equal(remote.body, undefined);
    assert.equal(new Headers(remote.headers).has('authorization'), false);
});

test('device pairing rejects different server identity, insecure alternate origin, and unsafe approval URLs', async (t) => {
    for (const approvalUrl of [
        'https://other.example.test/approve-device/' + claimId,
        'http://other.example.test/approve-device/' + claimId,
        'https://library.example.test/approve-device/' +
            claimId +
            '?secret=' +
            claimSecret,
        'https://library.example.test/wrong/path',
        'https://user:pass@library.example.test/approve-device/' + claimId,
        'https://library.example.test/approve-device/' + claimId + '#fragment',
    ]) {
        const fetch = t.mock.method(globalThis, 'fetch', async (url: string) =>
            Response.json(
                url.endsWith('/instance')
                    ? {
                          ...identity,
                          instanceId: url.startsWith(backend)
                              ? instanceId
                              : 'wrong-instance',
                      }
                    : { ...claimReply(), approvalUrl }
            )
        );
        await assert.rejects(
            startDevicePairing(backend, signal()),
            /does not match/
        );
        fetch.mock.restore();
    }
});

test('device pairing rejects a malformed or already expired claim before any polling', async (t) => {
    for (const expiresAt of [
        'invalid',
        new Date(Date.now() - 1000).toISOString(),
    ]) {
        const fetch = t.mock.method(globalThis, 'fetch', async (url: string) =>
            Response.json(
                url.endsWith('/instance')
                    ? identity
                    : { ...claimReply(), expiresAt }
            )
        );
        await assert.rejects(startDevicePairing(backend, signal()), /expired/);
        fetch.mock.restore();
    }
});

test('cancelling late approval discards the credential even when transport ignores abort', async (t) => {
    const controller = new AbortController();
    t.mock.method(globalThis, 'fetch', async () => {
        controller.abort();
        return Response.json({ status: 'approved', token, instanceId });
    });
    await assert.rejects(completeDevicePairing(claim(), controller.signal), {
        name: 'AbortError',
    });
});

test('pre-aborted and expired claims never reach the network; invalid completion is terminal', async (t) => {
    let reply: object = { status: 'pending' };
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json(reply)
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(startDevicePairing(backend, controller.signal), {
        name: 'AbortError',
    });
    await assert.rejects(
        completeDevicePairing({ ...claim(), expiresAt: 0 }, signal()),
        /expired/
    );
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(await completeDevicePairing(claim(), signal()), undefined);
    reply = { status: 'approved', token: 'invalid', instanceId };
    await assert.rejects(
        completeDevicePairing(claim(), signal()),
        /Invalid device pairing/
    );
    reply = { status: 'approved', token, instanceId: 'wrong-instance' };
    await assert.rejects(
        completeDevicePairing(claim(), signal()),
        /Invalid device pairing/
    );
});

test('only transient transport, rate limit and server errors retry the same unexpired claim', async (t) => {
    for (const status of [0, 429, 503, 400, 401, 403, 404]) {
        const fetch = t.mock.method(globalThis, 'fetch', async () => {
            if (status === 0) throw new TypeError('network failure');
            return new Response(null, { status });
        });
        await assert.rejects(
            completeDevicePairing(claim(), signal()),
            (failure) => {
                assert.equal(
                    retryableDevicePairingFailure(failure),
                    status === 0 || status === 429 || status === 503
                );
                return true;
            }
        );
        fetch.mock.restore();
    }
});

test('legacy packaged webOS uses typed native claim transport with no browser fallback or secret in QR', async (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const requests: Array<Record<string, unknown>> = [];
    let refuse = false;
    class Bridge {
        onservicecallback?: (text: string) => void;
        cancel() {
            /* synthetic native operation */
        }
        call(uri: string, body: string) {
            assert.equal(
                uri,
                'luna://com.iptvnator.tv.prototype.service/libraryPairing'
            );
            const input = JSON.parse(body);
            requests.push(input);
            const reply = refuse
                ? { returnValue: false, errorText: 'Library identity changed.' }
                : {
                      returnValue: true,
                      status: 200,
                      body:
                          input.action === 'instance'
                              ? identity
                              : input.action === 'start'
                                ? claimReply()
                                : { status: 'approved', token, instanceId },
                  };
            queueMicrotask(() =>
                this.onservicecallback?.(JSON.stringify(reply))
            );
        }
    }
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
            location: {
                protocol: 'file:',
                origin: 'file://com.iptvnator.tv.prototype',
            },
            PalmSystem: { identifier: 'com.iptvnator.tv.prototype' },
            PalmServiceBridge: Bridge,
            __IPTVNATOR_LEGACY_FETCH__: true,
        },
    });
    t.after(() =>
        previous
            ? Object.defineProperty(globalThis, 'window', previous)
            : Reflect.deleteProperty(globalThis, 'window')
    );
    const browser = t.mock.method(globalThis, 'fetch', async () => {
        throw Error('Unexpected browser fallback');
    });
    const current = await startDevicePairing(backend, signal());
    assert.equal(current.approvalUrl, claimReply().approvalUrl);
    assert.ok(!current.approvalUrl.includes(claimSecret));
    assert.deepEqual(await completeDevicePairing(current, signal()), {
        backend,
        instanceId,
        token,
    });
    assert.deepEqual(requests, [
        { backend, action: 'instance' },
        { backend, action: 'start', instanceId },
        { backend, action: 'complete', instanceId, claimId, claimSecret },
    ]);
    refuse = true;
    await assert.rejects(
        completeDevicePairing(current, signal()),
        /identity changed/
    );
    Reflect.deleteProperty(window, 'PalmServiceBridge');
    await assert.rejects(
        startDevicePairing(backend, signal()),
        /Native pairing service unavailable/
    );
    assert.equal(browser.mock.callCount(), 0);
});
