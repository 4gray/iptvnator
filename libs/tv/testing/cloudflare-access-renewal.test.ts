import { test } from 'node:test';
import assert from 'node:assert/strict';

import { accessFor, subscribeAccessRenewal } from '@iptvnator/tv/data-access';
import type { TvAccessSession } from '@iptvnator/tv/util';

const origin = 'https://synthetic.example.test',
    endpoint = 'https://test.cloudflareaccess.com/oauth/token',
    instanceId = 'synthetic';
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

for (const expires_in of [900, '900']) {
    test(`idle OAuth grant renews without replacing absent refresh token (${typeof expires_in})`, async (t) => {
        const old = session(Date.now() - 90 * 86400000);
        let saved: TvAccessSession | undefined;
        const dispose = subscribeAccessRenewal(async (_previous, next) => {
            saved = next;
        });
        t.after(dispose);
        t.mock.method(globalThis, 'fetch', async () =>
            Response.json({
                access_token: 'new-access',
                expires_in,
                token_type: 'Bearer',
            })
        );
        const result = await accessFor(
            old,
            origin + '/api',
            instanceId,
            signal()
        );
        assert.equal(result.refreshToken, old.refreshToken);
        assert.equal(result.deviceKey, old.deviceKey);
        assert.equal(result.instanceId, old.instanceId);
        assert.deepEqual(saved, result);
        // New subscription models process restart: no retained memory cache.
        dispose();
        const restarted = subscribeAccessRenewal(async () =>
            assert.fail('unnecessary renewal')
        );
        t.after(restarted);
        assert.deepEqual(
            await accessFor(result, origin + '/api', instanceId, signal()),
            result
        );
    });
}

test('rotated grant with transient storage refusal retries save without consuming refresh twice', async (t) => {
    const old = session(Date.now() - 1000);
    let writes = 0,
        requests = 0;
    t.after(
        subscribeAccessRenewal(async (previous, next) => {
            assert.deepEqual(previous, old);
            assert.equal(next.refreshToken, 'rotated-refresh');
            if (++writes === 1)
                throw new Error('synthetic transient write refusal');
        })
    );
    t.mock.method(globalThis, 'fetch', async () => {
        ++requests;
        return Response.json({
            access_token: 'new-access',
            refresh_token: 'rotated-refresh',
            expires_in: 900,
        });
    });
    await assert.rejects(
        accessFor(old, origin + '/api', instanceId, signal()),
        /could not be saved/
    );
    const renewed = await accessFor(old, origin + '/api', instanceId, signal());
    assert.equal(renewed.refreshToken, 'rotated-refresh');
    assert.equal(requests, 1);
    assert.equal(writes, 2);
});

for (const invalid of [
    { access_token: '', expires_in: 900 },
    { access_token: 'new', expires_in: '-1' },
    { access_token: 'new', expires_in: '1e9' },
    { access_token: 'new', expires_in: 900, refresh_token: null },
    { access_token: 'new', expires_in: 900, refresh_token: '' },
    { access_token: 'new', expires_in: 900, token_type: 'MAC' },
])
    test('malformed OAuth grant is refused without durable update', async (t) => {
        t.after(
            subscribeAccessRenewal(async () =>
                assert.fail('invalid grant saved')
            )
        );
        t.mock.method(globalThis, 'fetch', async () => Response.json(invalid));
        await assert.rejects(
            accessFor(
                session(Date.now() - 1000),
                origin + '/api',
                instanceId,
                signal()
            ),
            /Invalid Cloudflare renewal/
        );
    });

test('revoked OAuth grant remains rejected; stored session is not overwritten', async (t) => {
    t.after(
        subscribeAccessRenewal(async () => assert.fail('revoked grant saved'))
    );
    t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ error: 'invalid_grant' }, { status: 400 })
    );
    await assert.rejects(
        accessFor(
            session(Date.now() - 1000),
            origin + '/api',
            instanceId,
            signal()
        ),
        /session expired/
    );
});
