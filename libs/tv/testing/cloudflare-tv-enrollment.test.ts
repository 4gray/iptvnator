import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    authorizeTv,
    TvPairingExpiredError,
    accessFor,
    subscribeAccessRenewal,
    ServerLibrary,
} from '@iptvnator/tv/data-access';

import type { TvAccessSession } from '@iptvnator/tv/util';

const origin = 'https://synthetic.example.test',
    endpoint = 'https://test.cloudflareaccess.com/oauth/token',
    instanceId = 'synthetic',
    state = 'a'.repeat(43),
    proof = 'b'.repeat(43),
    inviteId = 'c'.repeat(43);
const signal = () => new AbortController().signal;

for (const rejectedClaim of [false, true]) {
    test(`short TV QR expiry is explicit (${rejectedClaim ? 'host removed request' : 'local deadline'})`, async (t) => {
        const calls: string[] = [];
        let observedDeadline = 0;
        const expiresAt = Date.now() + (rejectedClaim ? 15000 : 180);
        t.mock.method(globalThis, 'fetch', async (address: string) => {
            calls.push(address);
            if (address.endsWith('/.well-known/oauth-authorization-server'))
                return Response.json({
                    issuer: 'https://test.cloudflareaccess.com',
                    authorization_endpoint:
                        'https://test.cloudflareaccess.com/oauth/authorize',
                    token_endpoint: endpoint,
                });
            if (address.endsWith('/start'))
                return Response.json({
                    state,
                    proof,
                    expiresAt,
                    clientId: 'synthetic-client',
                    redirectUri: 'org.tvshell.iptvnator://oauth/callback',
                });
            if (address.endsWith('/claim') && rejectedClaim)
                return new Response(null, { status: 404 });
            assert.fail('Unexpected request after QR deadline or expiry.');
        });
        await assert.rejects(
            authorizeTv(origin, signal(), (_image, deadline) => {
                observedDeadline = deadline;
            }),
            TvPairingExpiredError
        );
        assert.equal(observedDeadline, expiresAt);
        assert.equal(calls.filter((url) => url.endsWith('/start')).length, 1);
        assert.equal(
            calls.filter((url) => url.endsWith('/claim')).length,
            rejectedClaim ? 1 : 0
        );
        assert.equal(calls.length, rejectedClaim ? 3 : 2);
    });
}
const session = (expiresAt = Date.now() + 500000): TvAccessSession => ({
    origin,
    instanceId,
    deviceKey: 'd'.repeat(43),
    provider: endpoint,
    clientId: 'synthetic-client',
    accessToken: 'synthetic-access',
    refreshToken: 'synthetic-refresh',
    expiresAt,
});

test('Cloudflare TV uses short phone QR, PKCE-only claim/token exchange and instance-bound device registration', async (t) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let qr = '';
    t.mock.method(
        globalThis,
        'fetch',
        async (address: string, init: RequestInit) => {
            calls.push({ url: address, init });
            assert.equal(init.redirect, 'error');
            assert.equal(init.credentials, 'omit');
            if (address.endsWith('/.well-known/oauth-authorization-server'))
                return Response.json({
                    issuer: 'https://test.cloudflareaccess.com',
                    authorization_endpoint:
                        'https://test.cloudflareaccess.com/oauth/authorize',
                    token_endpoint: endpoint,
                });
            if (address.endsWith('/start')) {
                assert.match(
                    JSON.parse(String(init.body)).codeChallenge,
                    /^[A-Za-z0-9_-]{43}$/
                );
                assert.equal(
                    new Headers(init.headers).has('authorization'),
                    false
                );
                return Response.json({
                    state,
                    proof,
                    expiresAt: Date.now() + 290000,
                    clientId: 'synthetic-client',
                    redirectUri: 'org.tvshell.iptvnator://oauth/callback',
                });
            }
            if (address.endsWith('/claim')) {
                assert.deepEqual(JSON.parse(String(init.body)), {
                    state,
                    proof,
                });
                return Response.json({
                    status: 'authorized',
                    code: 'synthetic-code',
                    inviteId,
                });
            }
            if (address === endpoint) {
                const body = new URLSearchParams(String(init.body));
                assert.equal(body.get('resource'), origin);
                assert.equal(body.get('grant_type'), 'authorization_code');
                assert.match(body.get('code_verifier')!, /^[A-Za-z0-9_-]{43}$/);
                return Response.json({
                    access_token: 'synthetic-access',
                    refresh_token: 'synthetic-refresh',
                    expires_in: 3600,
                });
            }
            if (address.endsWith('/instance'))
                return Response.json({
                    service: 'iptvnator',
                    apiVersion: 1,
                    storage: 'server',
                    instanceId,
                });
            assert.equal(address, origin + '/api/v1/device-pairing/cloudflare');
            assert.equal(
                new Headers(init.headers).get('x-iptvnator-instance-id'),
                instanceId
            );
            assert.match(
                new Headers(init.headers).get('x-iptvnator-device-key')!,
                /^[A-Za-z0-9_-]{43}$/
            );
            assert.deepEqual(JSON.parse(String(init.body)), {
                inviteId,
                name: 'IPTVnator TV',
            });
            return new Response(null, { status: 204 });
        }
    );
    const result = await authorizeTv(origin, signal(), (image) => (qr = image));
    assert.equal(result.instanceId, instanceId);
    assert.equal(result.origin, origin);
    assert.equal(calls.length, 6);
    assert.match(qr, /^data:image\/png;base64,/);
});

test('renewal is single flight, durably committed, and same device identity fences library requests', async (t) => {
    const old = session(Date.now() - 1000);
    let save = 0,
        renew = 0;
    t.after(
        subscribeAccessRenewal(async (prev, next) => {
            assert.deepEqual(prev, old);
            assert.equal(next.deviceKey, old.deviceKey);
            save++;
        })
    );
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async (address: string, init: RequestInit) => {
            if (address === endpoint) {
                renew++;
                const body = new URLSearchParams(String(init.body));
                assert.equal(body.get('refresh_token'), old.refreshToken);
                return Response.json({
                    access_token: 'renewed-access',
                    refresh_token: 'renewed-refresh',
                    expires_in: 3600,
                });
            }
            assert.ok(address.startsWith(origin + '/api/v1/'));
            const headers = new Headers(init.headers);
            assert.equal(headers.get('authorization'), 'Bearer renewed-access');
            assert.equal(headers.get('x-iptvnator-device-key'), old.deviceKey);
            assert.equal(headers.get('x-iptvnator-instance-id'), instanceId);
            return Response.json(
                address.endsWith('/instance')
                    ? {
                          service: 'iptvnator',
                          apiVersion: 1,
                          storage: 'server',
                          auth: 'token',
                          instanceId,
                      }
                    : []
            );
        }
    );
    await Promise.all([
        accessFor(old, origin + '/api', instanceId, signal()),
        accessFor(old, origin + '/api', instanceId, signal()),
    ]);
    assert.equal(renew, 1);
    assert.equal(save, 1);
    await new ServerLibrary(origin + '/api', '', instanceId, old).read(
        signal()
    );
    const before = fetch.mock.callCount();
    await assert.rejects(
        accessFor(old, 'https://other.test/api', instanceId, signal())
    );
    assert.equal(fetch.mock.callCount(), before);
});

for (const outcome of [
    'active',
    'revoked',
    'unknown',
    'wrong-instance',
    'cancelled',
] as const) {
    test(`explicit same-device reauthorization: ${outcome}`, async (t) => {
        const { reauthorizeCloudflareTv } =
            await import('../data-access/src/cloudflare-tv-enrollment');
        const previous = session(Date.now() - 1000);
        const abort = new AbortController();
        const now = Date.now();
        let checks = 0;
        t.mock.method(
            globalThis,
            'fetch',
            async (address: string, init: RequestInit) => {
                const headers = new Headers(init.headers);
                assert.equal(init.redirect, 'error');
                assert.equal(init.credentials, 'omit');
                if (address.endsWith('/.well-known/oauth-authorization-server'))
                    return Response.json({
                        issuer: 'https://test.cloudflareaccess.com',
                        authorization_endpoint:
                            'https://test.cloudflareaccess.com/oauth/authorize',
                        token_endpoint: endpoint,
                    });
                if (address.endsWith('/start'))
                    return Response.json({
                        state,
                        proof,
                        expiresAt: Date.now() + 290000,
                        clientId: 'new-client',
                        redirectUri: 'org.tvshell.iptvnator://oauth/callback',
                    });
                if (address.endsWith('/claim'))
                    return Response.json({
                        status: 'authorized',
                        code: 'new-code',
                        inviteId,
                    });
                if (address === endpoint) {
                    assert.equal(
                        new URLSearchParams(String(init.body)).get('client_id'),
                        'new-client'
                    );
                    assert.equal(
                        new URLSearchParams(String(init.body)).get('resource'),
                        origin
                    );
                    return Response.json({
                        access_token: 'new-access',
                        refresh_token: 'new-refresh',
                        expires_in: 900,
                    });
                }
                assert.equal(headers.get('authorization'), 'Bearer new-access');
                if (address.endsWith('/instance'))
                    return Response.json({
                        service: 'iptvnator',
                        apiVersion: 1,
                        storage: 'server',
                        instanceId:
                            outcome === 'wrong-instance'
                                ? 'replacement'
                                : instanceId,
                    });
                assert.equal(
                    address,
                    origin + '/api/v1/device-pairing/cloudflare'
                );
                ++checks;
                assert.equal(
                    headers.get('x-iptvnator-device-key'),
                    previous.deviceKey
                );
                assert.equal(
                    headers.get('x-iptvnator-instance-id'),
                    instanceId
                );
                assert.deepEqual(JSON.parse(String(init.body)), {
                    inviteId: '',
                    name: 'IPTVnator TV',
                });
                if (outcome === 'cancelled') abort.abort();
                return new Response(null, {
                    status:
                        outcome === 'revoked' || outcome === 'unknown'
                            ? 403
                            : 204,
                });
            }
        );
        let qr = 0;
        const done = reauthorizeCloudflareTv(previous, abort.signal, () => {
            qr++;
        });
        if (outcome === 'active') {
            const result = await done;
            assert.equal(result.deviceKey, previous.deviceKey);
            assert.equal(result.instanceId, previous.instanceId);
            assert.equal(result.origin, previous.origin);
            assert.equal(result.clientId, 'new-client');
            assert.equal(result.accessToken, 'new-access');
            assert.equal(result.refreshToken, 'new-refresh');
            assert.ok(result.expiresAt > now);
        } else await assert.rejects(done);
        assert.equal(checks, outcome === 'wrong-instance' ? 0 : 1);
        assert.equal(qr, 1);
        assert.equal(previous.accessToken, 'synthetic-access');
        assert.equal(previous.refreshToken, 'synthetic-refresh');
    });
}

test('same-device authorization rejects an unverified stored origin before making a request', async (t) => {
    const { reauthorizeCloudflareTv } =
        await import('../data-access/src/cloudflare-tv-enrollment');
    t.mock.method(globalThis, 'fetch', async () => assert.fail('no request'));
    await assert.rejects(
        reauthorizeCloudflareTv(
            { ...session(), origin: 'http://synthetic.example.test' },
            signal(),
            () => assert.fail('no QR')
        )
    );
});
