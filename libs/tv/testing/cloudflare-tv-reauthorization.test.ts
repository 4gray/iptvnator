import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { reauthorizeCloudflareTv } from '@iptvnator/tv/data-access';
import type { TvAccessSession } from '@iptvnator/tv/util';

const origin = 'https://synthetic.example.test',
    endpoint = 'https://test.cloudflareaccess.com/oauth/token',
    instanceId = 'synthetic',
    state = 'a'.repeat(43),
    proof = 'b'.repeat(43),
    inviteId = 'c'.repeat(43);
const signal = () => new AbortController().signal;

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

for (const outcome of [
    'active',
    'revoked',
    'unknown',
    'wrong-instance',
    'cancelled',
] as const) {
    test(`explicit same-device reauthorization: ${outcome}`, async (t) => {
        const previous = session(Date.now() - 1000);
        const abort = new AbortController();
        const now = Date.now();
        let checks = 0;
        let challenge = '';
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
                if (address.endsWith('/start')) {
                    const start = JSON.parse(String(init.body));
                    assert.equal(start.callbackMode, 'android');
                    assert.match(start.codeChallenge, /^[A-Za-z0-9_-]{43}$/);
                    challenge = start.codeChallenge;
                    return Response.json({
                        state,
                        proof,
                        expiresAt: Date.now() + 290000,
                        clientId: 'new-client',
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
                        code: 'new-code',
                        inviteId,
                    });
                }
                if (address === endpoint) {
                    const form = new URLSearchParams(String(init.body));
                    const verifier = form.get('code_verifier')!;
                    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
                    assert.equal(
                        createHash('sha256')
                            .update(verifier)
                            .digest('base64url'),
                        challenge
                    );
                    assert.equal(form.get('grant_type'), 'authorization_code');
                    assert.equal(form.get('code'), 'new-code');
                    assert.equal(
                        form.get('redirect_uri'),
                        'org.tvshell.iptvnator://oauth/callback'
                    );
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
    t.mock.method(globalThis, 'fetch', async () => assert.fail('no request'));
    await assert.rejects(
        reauthorizeCloudflareTv(
            { ...session(), origin: 'http://synthetic.example.test' },
            signal(),
            () => assert.fail('no QR')
        )
    );
});

test('cancelled same-device metadata cannot start a fresh QR or exchange', async (t) => {
    const abort = new AbortController();
    const mocked = t.mock.method(globalThis, 'fetch', async () => {
        abort.abort();
        return Response.json({
            issuer: origin,
            authorization_endpoint: origin + '/authorize',
            token_endpoint: origin + '/token',
        });
    });
    await assert.rejects(
        reauthorizeCloudflareTv(session(), abort.signal, () =>
            assert.fail('no QR')
        ),
        /cancelled/i
    );
    assert.equal(mocked.mock.callCount(), 1);
});
