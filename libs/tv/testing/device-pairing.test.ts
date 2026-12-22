import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    completeDevicePairing,
    startDevicePairing,
} from '@iptvnator/tv/data-access';

const backend = 'https://library.example.test/api';
const claimId = 'a'.repeat(43);
const claimSecret = 'b'.repeat(43);
const token = 'c'.repeat(43);
const claimReply = {
    claimId,
    claimSecret,
    confirmationCode: '123456',
    approvalUrl: 'https://library.example.test/approve-device/' + claimId,
};
const signal = () => new AbortController().signal;

test('device pairing uses only the public claim in the QR and never sends browser credentials', async (t) => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init?: RequestInit) => {
            requests.push({ url, init });
            return Response.json(
                url.endsWith('/start')
                    ? claimReply
                    : {
                          status: 'approved',
                          token,
                          instanceId: 'synthetic-instance',
                      }
            );
        }
    );
    const claim = await startDevicePairing(backend, signal());
    assert.equal(claim.approvalUrl, claimReply.approvalUrl);
    assert.ok(!claim.approvalUrl.includes(claimSecret));
    assert.deepEqual(await completeDevicePairing(claim, signal()), {
        backend,
        instanceId: 'synthetic-instance',
        token,
    });
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(requests[0].url, backend + '/v1/device-pairing/start');
    assert.equal(requests[1].url, backend + '/v1/device-pairing/complete');
    assert.deepEqual(JSON.parse(String(requests[1].init?.body)), {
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

test('device pairing rejects approval links on another origin or unexpected path', async (t) => {
    for (const approvalUrl of [
        'https://other.example.test/approve-device/' + claimId,
        'https://library.example.test/approve-device/' +
            claimId +
            '?secret=' +
            claimSecret,
        'https://library.example.test/wrong/path',
    ]) {
        const fetch = t.mock.method(globalThis, 'fetch', async () =>
            Response.json({ ...claimReply, approvalUrl })
        );
        await assert.rejects(
            startDevicePairing(backend, signal()),
            /does not match/
        );
        fetch.mock.restore();
    }
});

test('cancelling late approval discards the credential even when transport ignores abort', async (t) => {
    const controller = new AbortController();
    t.mock.method(globalThis, 'fetch', async () => {
        controller.abort();
        return Response.json({
            status: 'approved',
            token,
            instanceId: 'synthetic-instance',
        });
    });
    await assert.rejects(
        completeDevicePairing({ backend, ...claimReply }, controller.signal),
        { name: 'AbortError' }
    );
});

test('pre-aborted claims never reach the network; pending and malformed approvals stay separate', async (t) => {
    let reply: object = { status: 'pending' };
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        Response.json(reply)
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(startDevicePairing(backend, controller.signal), {
        name: 'AbortError',
    });
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(
        await completeDevicePairing({ backend, ...claimReply }, signal()),
        undefined
    );
    reply = {
        status: 'approved',
        token: 'invalid',
        instanceId: 'synthetic-instance',
    };
    await assert.rejects(
        completeDevicePairing({ backend, ...claimReply }, signal()),
        /Invalid device pairing/
    );
});
