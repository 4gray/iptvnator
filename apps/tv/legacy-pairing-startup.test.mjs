import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as tvData from '@iptvnator/tv/data-access';
import * as tvUtil from '@iptvnator/tv/util';

const { startDevicePairing } = tvData.default ?? tvData;
const { phonePairingAvailable } = tvUtil.default ?? tvUtil;

/** Exercises the exact startup module imported by main.tsx, never a forged marker. */
test('legacy packaged webOS startup selects the native pairing lane without exposing the unqualified UI', async (t) => {
    const backend = 'https://library.example.test/api';
    const claimId = 'a'.repeat(43);
    const reply = {
        claimId,
        claimSecret: 'b'.repeat(43),
        confirmationCode: '123456',
        expiresAt: new Date(Date.now() + 300000).toISOString(),
        approvalUrl: 'https://library.example.test/approve-device/' + claimId,
    };
    const identity = {
        service: 'iptvnator',
        apiVersion: 1,
        storage: 'server',
        instanceId: 'synthetic-instance',
        auth: 'token',
    };
    const requests = [];
    class Bridge {
        cancel() {
            /* Synthetic native request. */
        }
        call(uri, body) {
            assert.equal(
                uri,
                'luna://com.iptvnator.tv.prototype.service/libraryPairing'
            );
            const input = JSON.parse(body);
            requests.push(input);
            queueMicrotask(() =>
                this.onservicecallback(
                    JSON.stringify({
                        returnValue: true,
                        status: 200,
                        body: input.action === 'instance' ? identity : reply,
                    })
                )
            );
        }
    }
    const browser = t.mock.method(globalThis, 'fetch', async (url) =>
        Response.json(url.endsWith('/instance') ? identity : reply)
    );
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const oldElement = Object.getOwnPropertyDescriptor(globalThis, 'Element');
    const host = {
        AbortController: undefined,
        fetch: globalThis.fetch,
        document: {
            createDocumentFragment: () => new EventTarget(),
            querySelector: () => null,
        },
        location: {
            protocol: 'file:',
            origin: 'file://com.iptvnator.tv.prototype',
        },
        navigator: {
            userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/53.0.2785.34',
        },
        PalmSystem: { identifier: 'com.iptvnator.tv.prototype' },
        PalmServiceBridge: Bridge,
    };
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: host,
    });
    Object.defineProperty(globalThis, 'Element', {
        configurable: true,
        value: class SyntheticElement {},
    });
    t.after(() => {
        for (const [key, previous] of [
            ['window', oldWindow],
            ['Element', oldElement],
        ]) {
            if (previous) Object.defineProperty(globalThis, key, previous);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    assert.equal(host.__IPTVNATOR_LEGACY_FETCH__, undefined);
    await import('./src/legacy-capabilities.ts');
    assert.equal(host.__IPTVNATOR_LEGACY_FETCH__, true);
    const controller = () => new host.AbortController();
    const claim = await startDevicePairing(backend, controller().signal);
    assert.equal(claim.approvalUrl, reply.approvalUrl);
    assert.ok(!claim.approvalUrl.includes(reply.claimSecret));
    assert.deepEqual(requests, [
        { backend, action: 'instance' },
        { backend, action: 'start', instanceId: identity.instanceId },
    ]);
    assert.equal(browser.mock.callCount(), 0);
    Reflect.deleteProperty(host, 'PalmServiceBridge');
    await assert.rejects(
        startDevicePairing(backend, controller().signal),
        /Native pairing service unavailable/
    );
    assert.equal(browser.mock.callCount(), 0);
    assert.equal(phonePairingAvailable('file:'), false);

    // Missing AbortController in another packaged platform must not activate webOS IPC.
    Reflect.deleteProperty(host, 'PalmSystem');
    host.navigator.userAgent = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0)';
    host.tizen = {};
    assert.equal(
        (await startDevicePairing(backend, controller().signal)).claimId,
        claimId
    );
    assert.equal(browser.mock.callCount(), 2);
    assert.equal(requests.length, 2);

    // Browser delivery on the same legacy engine keeps its existing browser route.
    Reflect.deleteProperty(host, 'tizen');
    host.navigator.userAgent = 'Mozilla/5.0 (Web0S; Linux/SmartTV)';
    host.location = {
        protocol: 'https:',
        origin: 'https://library.example.test',
    };
    assert.equal(
        (await startDevicePairing(backend, controller().signal)).claimId,
        claimId
    );
    assert.equal(browser.mock.callCount(), 4);
    assert.equal(requests.length, 2);
});
