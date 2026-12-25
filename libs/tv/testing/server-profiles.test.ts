import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ServerLibrary } from '@iptvnator/tv/data-access';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';

const url = 'https://library.test/api';
const id = '11111111-2222-4333-8444-555555555555';
const instance = 'synthetic-library';
const defaultProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#123456',
    hasPin: false,
    kids: false,
    sortOrder: 0,
};
const adult = {
    id,
    scope: profileScope(id),
    name: 'Robin',
    colour: '#123456',
    hasPin: true,
    kids: false,
    sortOrder: 1,
};
const list = { enabled: true, revision: 1, profiles: [defaultProfile, adult] };
const info = {
    service: 'iptvnator',
    apiVersion: 1,
    instanceId: instance,
    storage: 'server',
    auth: 'token',
    capabilities: ['profiles-v1'],
};

function fixture(callback: (path: string, init: RequestInit) => unknown) {
    const requests: Array<{ path: string; init: RequestInit }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
        const path = String(input).replace(url + '/v1', '');
        requests.push({ path, init });
        const result = await callback(path, init);
        return result instanceof Response ? result : Response.json(result);
    };
    return {
        requests,
        restore: () => {
            globalThis.fetch = original;
        },
    };
}

test('profiles discovery verifies saved instance before sending exact credentials and scope header', async () => {
    const f = fixture((path) => (path === '/instance' ? info : list));
    try {
        const client = new ServerLibrary(url, 'synthetic-token', instance);
        assert.deepEqual(
            await client.listProfiles(new AbortController().signal),
            list
        );
        assert.deepEqual(
            f.requests.map((r) => r.path),
            ['/instance', '/profiles']
        );
        assert.equal(
            new Headers(f.requests[0].init.headers).has('authorization'),
            false
        );
        assert.equal(f.requests[0].init.credentials, 'omit');
        assert.equal(
            new Headers(f.requests[1].init.headers).get('authorization'),
            'Bearer synthetic-token'
        );
        assert.equal(
            new Headers(f.requests[1].init.headers).get(
                'x-iptvnator-instance-id'
            ),
            instance
        );
        assert.equal(f.requests[1].init.credentials, 'omit');
        assert.equal(f.requests[1].init.redirect, 'error');
        assert.equal(f.requests[1].init.cache, 'no-store');
    } finally {
        f.restore();
    }
});

test('missing expected instance, unexpected server, and unsupported capability do not expose a profile token', async () => {
    for (const response of [
        { ...info, instanceId: 'different' },
        { ...info, capabilities: [] },
    ]) {
        const f = fixture(() => response);
        try {
            const signal = new AbortController().signal;
            await assert.rejects(
                new ServerLibrary(url, 'synthetic-token').listProfiles(signal)
            );
            assert.equal(f.requests.length, 0);
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            if (response.instanceId === instance)
                assert.equal(await client.listProfiles(signal), undefined);
            else await assert.rejects(client.listProfiles(signal));
            assert.deepEqual(
                f.requests.map((r) => r.path),
                ['/instance']
            );
            assert.equal(
                new Headers(f.requests[0].init.headers).has('authorization'),
                false
            );
        } finally {
            f.restore();
        }
    }
});

test('selection refuses disabled profiles, kids, unknown scope and malformed server responses', async () => {
    for (const response of [
        { ...list, enabled: false },
        {
            ...list,
            profiles: [defaultProfile, { ...adult, kids: true, hasPin: false }],
        },
        { ...list, profiles: [defaultProfile] },
        { ...list, profiles: [defaultProfile, { ...adult, scope: 'shared' }] },
        { ...list, profiles: [defaultProfile, adult, adult] },
    ]) {
        const f = fixture((path) => (path === '/instance' ? info : response));
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            await assert.rejects(
                client.selectProfile(id, '1234', new AbortController().signal)
            );
            assert.deepEqual(
                f.requests.map((r) => r.path),
                ['/instance', '/profiles']
            );
        } finally {
            f.restore();
        }
    }
});

test('locked adult selection requires explicit unlock success and fresh unchanged profile list', async () => {
    for (const result of [
        Response.json({ unlocked: false }),
        Response.json({ code: 'pin_locked' }, { status: 429 }),
        { unlocked: true },
    ]) {
        const f = fixture((path) =>
            path === '/instance' ? info : path === '/profiles' ? list : result
        );
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            const signal = new AbortController().signal;
            await assert.rejects(client.selectProfile(id, '', signal));
            assert.equal(
                f.requests.filter((r) => r.path.endsWith('/unlock')).length,
                0
            );
            f.requests.length = 0;
            const choosing = client.selectProfile(id, '1234', signal);
            if (result instanceof Response) await assert.rejects(choosing);
            else {
                assert.deepEqual(await choosing, adult);
                assert.deepEqual(
                    f.requests.map((r) => r.path),
                    [
                        '/instance',
                        '/profiles',
                        '/instance',
                        '/profiles/' + id + '/unlock',
                        '/instance',
                        '/profiles',
                    ]
                );
            }
            const unlock = f.requests.find((r) => r.path.endsWith('/unlock'));
            assert.ok(unlock);
            assert.equal(unlock.init.method, 'POST');
            assert.deepEqual(JSON.parse(String(unlock.init.body)), {
                pin: '1234',
            });
            assert.equal(
                new Headers(unlock.init.headers).get('x-iptvnator-instance-id'),
                instance
            );
        } finally {
            f.restore();
        }
    }
});

test('stale library or changed household cannot publish an unlocked profile', async () => {
    for (const replaceServer of [true, false]) {
        let verified = 0;
        let listed = 0;
        const f = fixture((path) => {
            if (path === '/instance')
                return ++verified === 2 && replaceServer
                    ? { ...info, instanceId: 'replacement' }
                    : info;
            if (path === '/profiles')
                return ++listed === 2
                    ? { ...list, revision: 2, enabled: false }
                    : list;
            return { unlocked: true };
        });
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            await assert.rejects(
                client.selectProfile(id, '1234', new AbortController().signal)
            );
            assert.equal(
                f.requests.filter((r) => r.path.endsWith('/unlock')).length,
                replaceServer ? 0 : 1
            );
        } finally {
            f.restore();
        }
    }
});

test('pre-cancel and delayed unlock response cannot publish a selected profile', async () => {
    const abort = new AbortController();
    const f = fixture((path) => {
        if (path === '/instance') return info;
        if (path === '/profiles') return list;
        abort.abort();
        return { unlocked: true };
    });
    try {
        const client = new ServerLibrary(url, 'synthetic-token', instance);
        const cancelled = new AbortController();
        cancelled.abort();
        await assert.rejects(
            client.selectProfile(id, '1234', cancelled.signal)
        );
        assert.equal(f.requests.length, 0);
        await assert.rejects(client.selectProfile(id, '1234', abort.signal));
        assert.equal(
            f.requests.filter((r) => r.path === '/profiles').length,
            1
        );
    } finally {
        f.restore();
    }
});

test('explicit unprotected adult choice stays read-only and sends no profile PIN', async () => {
    const f = fixture((path) =>
        path === '/instance'
            ? info
            : {
                  ...list,
                  profiles: [defaultProfile, { ...adult, hasPin: false }],
              }
    );
    try {
        const client = new ServerLibrary(url, 'synthetic-token', instance);
        const selected = await client.selectProfile(
            id,
            '1234',
            new AbortController().signal
        );
        assert.deepEqual(selected, { ...adult, hasPin: false });
        assert.deepEqual(
            f.requests.map((r) => r.path),
            ['/instance', '/profiles']
        );
        assert.equal(f.requests[1].init.body, undefined);
        assert.equal(f.requests[1].init.method, undefined);
    } finally {
        f.restore();
    }
});

test('token-authenticated library refuses missing token before listing profiles', async () => {
    const f = fixture(() => info);
    try {
        const client = new ServerLibrary(url, '', instance);
        await assert.rejects(client.listProfiles(new AbortController().signal));
        assert.deepEqual(
            f.requests.map((r) => r.path),
            ['/instance']
        );
    } finally {
        f.restore();
    }
});
const locked = { ...defaultProfile, hasPin: true };
const household = { ...list, profiles: [locked, adult] };

test('a locked Default remains listed alongside other selectable adults', async () => {
    const f = fixture((path) =>
        path === '/instance'
            ? info
            : path.endsWith('/unlock')
              ? { unlocked: true }
              : household
    );
    try {
        const client = new ServerLibrary(url, 'synthetic-token', instance);
        const signal = new AbortController().signal;
        assert.deepEqual(await client.listProfiles(signal), household);
        assert.deepEqual(await client.selectProfile(id, '1234', signal), adult);
    } finally {
        f.restore();
    }
});

test('protected Default uses the same unlock contract, and rejects wrong PIN', async () => {
    for (const correct of [false, true]) {
        const f = fixture((path) =>
            path === '/instance'
                ? info
                : path === '/profiles'
                  ? household
                  : correct
                    ? { unlocked: true }
                    : Response.json({ code: 'wrong_pin' }, { status: 403 })
        );
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            const signal = new AbortController().signal;
            await assert.rejects(
                client.selectProfile('default', '', signal),
                /Enter the profile PIN/
            );
            assert.equal(
                f.requests.filter((r) => r.path.endsWith('/unlock')).length,
                0
            );
            const selection = client.selectProfile('default', '1234', signal);
            if (correct) assert.deepEqual(await selection, locked);
            else await assert.rejects(selection);
            const unlock = f.requests.filter((r) => r.path.endsWith('/unlock'));
            assert.equal(unlock.length, 1);
            assert.equal(unlock[0].path, '/profiles/default/unlock');
            assert.equal(unlock[0].init.method, 'POST');
            assert.deepEqual(JSON.parse(String(unlock[0].init.body)), {
                pin: '1234',
            });
        } finally {
            f.restore();
        }
    }
});

test('protected Default selection fails after cancellation or changed revision', async () => {
    for (const cancel of [false, true]) {
        const abort = new AbortController();
        let listed = 0;
        const f = fixture((path) => {
            if (path === '/instance') return info;
            if (path === '/profiles')
                return ++listed === 2
                    ? { ...household, revision: 2 }
                    : household;
            if (cancel) abort.abort();
            return { unlocked: true };
        });
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            await assert.rejects(
                client.selectProfile('default', '1234', abort.signal),
                cancel ? /cancelled/ : /changed/
            );
            assert.equal(
                f.requests.filter((r) => r.path === '/profiles/default/unlock')
                    .length,
                1
            );
            assert.equal(listed, cancel ? 1 : 2);
        } finally {
            f.restore();
        }
    }
});

test('Default cannot be a kids profile, regardless of its PIN', async () => {
    for (const hasPin of [false, true]) {
        const f = fixture((path) =>
            path === '/instance'
                ? info
                : {
                      ...list,
                      profiles: [
                          { ...defaultProfile, kids: true, hasPin },
                          adult,
                      ],
                  }
        );
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            await assert.rejects(
                client.listProfiles(new AbortController().signal),
                /Invalid server profile list/
            );
            assert.equal(f.requests.length, 2);
        } finally {
            f.restore();
        }
    }
});

for (const changed of [false, true]) {
    test(`native profile activation fences revision without duplicate identity requests (changed=${changed})`, async () => {
        const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
        const paths: string[] = [];
        let reads = 0;
        class Bridge {
            onservicecallback?: (raw: string) => void;
            call(_uri: string, text: string) {
                const payload = JSON.parse(text);
                paths.push(payload.path);
                const isInstance = payload.path === '/v1/instance';
                const value = isInstance
                    ? info
                    : payload.path.endsWith('/unlock')
                      ? { unlocked: true }
                      : { ...list, revision: changed && ++reads > 1 ? 2 : 1 };
                // Native service verifies identity before every nonpublic operation.
                setTimeout(
                    () =>
                        this.onservicecallback?.(
                            JSON.stringify({
                                returnValue: true,
                                status: 200,
                                body: JSON.stringify(value),
                            })
                        ),
                    isInstance ? 50 : 100
                );
            }
            cancel() {
                /* synthetic */
            }
        }
        Object.defineProperty(globalThis, 'window', {
            configurable: true,
            value: {
                PalmServiceBridge: Bridge,
                PalmSystem: { identifier: 'com.iptvnator.tv.synthetic' },
                location: { protocol: 'file:' },
                __IPTVNATOR_LEGACY_FETCH__: true,
            },
        });
        try {
            const client = new ServerLibrary(url, 'synthetic-token', instance);
            if (changed)
                await assert.rejects(
                    client.selectProfile(
                        id,
                        '1234',
                        new AbortController().signal
                    ),
                    /changed/
                );
            else
                assert.deepEqual(
                    await client.selectProfile(
                        id,
                        '1234',
                        new AbortController().signal
                    ),
                    adult
                );
            assert.deepEqual(paths, [
                '/v1/instance',
                '/v1/profiles',
                `/v1/profiles/${id}/unlock`,
                '/v1/profiles',
            ]);
        } finally {
            if (original) Object.defineProperty(globalThis, 'window', original);
            else Reflect.deleteProperty(globalThis, 'window');
        }
    });
}
