import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    accessFor,
    subscribeAccessRenewal,
    ServerLibrary,
    CloudflareRenewalError,
    UserDataRepository,
} from '@iptvnator/tv/data-access';
import { initialData, type TvAccessSession } from '@iptvnator/tv/util';

const origin = 'https://synthetic.example.test',
    endpoint = 'https://test.cloudflareaccess.com/oauth/token',
    instanceId = 'synthetic';
const signal = () => new AbortController().signal;

function resetRenewalCache() {
    subscribeAccessRenewal(async () => assert.fail('unexpected renewal'))();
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

test('expired saved access runs the native refresh path and preserves session on issuer HTTP 400', async (t) => {
    resetRenewalCache();

    const original = session(Date.now() - 1000);
    let renewals = 0,
        profileRequests = 0,
        saves = 0;
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    class Native {
        onservicecallback?: (value: string) => void;
        call(uri: string, text: string) {
            const request = JSON.parse(text);
            if (uri.endsWith('/secureRequest')) {
                renewals++;
                assert.equal(request.origin, origin);
                assert.equal(request.url, endpoint);
                assert.equal(request.method, 'POST');
                const form = new URLSearchParams(request.body);
                assert.equal(form.get('grant_type'), 'refresh_token');
                assert.equal(form.get('refresh_token'), original.refreshToken);
                assert.equal(form.get('resource'), original.origin);
            } else profileRequests++;
            queueMicrotask(() =>
                this.onservicecallback?.(
                    JSON.stringify({
                        returnValue: true,
                        status: 400,
                        body: JSON.stringify({
                            error: 'invalid_grant',
                            error_description: 'synthetic opaque refusal',
                        }),
                    })
                )
            );
        }
        cancel() {
            /* synthetic one-shot reply */
        }
    }
    Object.defineProperty(globalThis, 'window', {
        value: {
            __IPTVNATOR_LEGACY_FETCH__: true,
            location: { protocol: 'file:' },
            PalmServiceBridge: Native,
            PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
        },
        configurable: true,
    });
    t.after(() => {
        if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    });
    t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('unexpected browser fetch');
    });
    t.after(
        subscribeAccessRenewal(async () => {
            saves++;
        })
    );
    const client = new ServerLibrary(origin + '/api', '', instanceId, original);
    await assert.rejects(
        client.listProfiles(signal()),
        (error: unknown) =>
            error instanceof CloudflareRenewalError &&
            error.reauthorizationRequired &&
            error.status === 400
    );
    await assert.rejects(
        client.listProfiles(signal()),
        (error: unknown) =>
            error instanceof CloudflareRenewalError &&
            error.reauthorizationRequired &&
            error.status === 400
    );
    assert.equal(renewals, 1, 'refused grant is briefly backoff-fenced');
    assert.equal(profileRequests, 0);
    assert.equal(saves, 0);
    assert.equal(original.refreshToken, 'synthetic-refresh');
    const now = Date.now();
    t.mock.method(Date, 'now', () => now + 30001);
    await assert.rejects(client.listProfiles(signal()), /session expired/);
    assert.equal(
        renewals,
        2,
        'explicit retry after bounded backoff reaches issuer'
    );
    assert.equal(saves, 0);
});

test('explicit same-device reauthorization preserves every non-grant field and rejects stale or foreign writes', async (t) => {
    resetRenewalCache();
    t.after(resetRenewalCache);

    const old = session(Date.now() - 1000);
    const initial = {
        ...initialData(),
        activeId: 'synthetic-source',
        library: {
            url: origin + '/api',
            token: '',
            instanceId,
            access: old,
            lastSync: 0,
            originals: {},
        },
        theme: 'graphite' as const,
    };
    let stored = initial,
        writes = 0,
        fail = false;
    const repo = new UserDataRepository(
        {
            read: async () => stored,
            write: async (d) => {
                if (fail) throw Error('synthetic write refusal');
                writes++;
                stored = d as typeof initial;
                return d;
            },
        },
        () => undefined
    );
    await repo.load();
    const next = {
        ...old,
        clientId: 'new-synthetic-client',
        provider: origin + '/oauth/replacement',
        accessToken: 'new-approved-access',
        refreshToken: 'new-approved-refresh',
        expiresAt: Date.now() + 900000,
    };
    await assert.rejects(
        repo.renewCloudflare(old, next),
        /profile session is no longer active/
    );
    for (const foreign of [
        { ...next, deviceKey: 'q'.repeat(43) },
        { ...next, instanceId: 'different' },
        { ...next, origin: 'https://foreign.test' },
        { ...next, expiresAt: Date.now() - 1 },
    ])
        await assert.rejects(
            repo.reauthorizeCloudflare(old, foreign, signal())
        );
    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(repo.reauthorizeCloudflare(old, next, aborted.signal));
    fail = true;
    await assert.rejects(repo.reauthorizeCloudflare(old, next, signal()));
    assert.deepEqual(stored, initial);
    assert.equal(writes, 0);
    fail = false;
    await repo.reauthorizeCloudflare(old, next, signal());
    assert.equal(writes, 1);
    assert.deepEqual(stored, {
        ...initial,
        library: { ...initial.library, access: next },
    });
    await assert.rejects(repo.reauthorizeCloudflare(old, next, signal()));
    assert.equal(writes, 1);
    // Linked sources keep the original device binding when an issuer changes.
    t.after(
        subscribeAccessRenewal((previous, renewed) =>
            repo.renewCloudflare(previous, renewed)
        )
    );
    const fetch = t.mock.method(
        globalThis,
        'fetch',
        async (url: string, init: RequestInit) => {
            assert.equal(url, next.provider);
            assert.equal(
                new URLSearchParams(String(init.body)).get('refresh_token'),
                next.refreshToken
            );
            return Response.json({
                access_token: 'approved-rotation',
                expires_in: 900,
            });
        }
    );
    const read = (access: TvAccessSession) =>
        accessFor(access, origin + '/api', instanceId, signal());
    assert.deepEqual(await read(old), next);
    const older = { ...old, expiresAt: next.expiresAt + 60000 };
    assert.deepEqual(await read(older), next);
    for (const unrelated of [
        { ...older, deviceKey: 'q'.repeat(43) },
        { ...older, clientId: 'other-synthetic-client' },
        { ...older, provider: origin + '/oauth/another' },
    ])
        assert.deepEqual(await read(unrelated), unrelated);
    assert.equal(fetch.mock.callCount(), 0);
    t.mock.method(Date, 'now', () => next.expiresAt + 1);
    const rotated = await read(old);
    assert.equal(rotated.accessToken, 'approved-rotation');
    assert.deepEqual(await read(next), rotated);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(writes, 2);
});

test('same-device reauthorization fences an older delayed refresh grant before storage', async (t) => {
    resetRenewalCache();

    const old = session(Date.now() - 1000);
    let stored = {
        ...initialData(),
        library: {
            url: origin + '/api',
            token: '',
            instanceId,
            access: old,
            lastSync: 0,
            originals: {},
        },
    };
    let writes = 0;
    const repo = new UserDataRepository(
        {
            read: async () => stored,
            write: async (d) => {
                stored = d as typeof stored;
                writes++;
                return d;
            },
        },
        () => undefined
    );
    await repo.load();
    t.after(
        subscribeAccessRenewal((previous, next) =>
            repo.renewCloudflare(previous, next)
        )
    );
    let release!: (reply: Response) => void;
    const held = new Promise<Response>((resolve) => {
        release = resolve;
    });
    t.mock.method(globalThis, 'fetch', async () => held);
    const refreshing = accessFor(old, origin + '/api', instanceId, signal());
    const next = {
        ...old,
        accessToken: 'new-approved-access',
        refreshToken: 'new-approved-refresh',
        expiresAt: Date.now() + 900000,
    };
    await repo.reauthorizeCloudflare(old, next, signal());
    release(
        Response.json({
            access_token: 'late-rotated',
            refresh_token: 'late-refresh',
            expires_in: 3600,
        })
    );
    await assert.rejects(refreshing, /changed while renewing/);
    assert.equal(writes, 1);
    assert.deepEqual(stored.library.access, next);
    assert.deepEqual(
        await accessFor(old, origin + '/api', instanceId, signal()),
        next
    );
    assert.deepEqual(
        await accessFor(next, origin + '/api', instanceId, signal()),
        next
    );
});
