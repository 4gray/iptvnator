import { createWebBackendApp } from '../web-backend-app';
import {
    StubHttpClient,
    resolvePublicHost,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage } from './server-storage.spec-helpers';
import { DevicePairingStore } from './device-pairing-store';
const source = {
    _id: 'synthetic',
    title: 'Synthetic',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic-user',
    password: 'synthetic-secret',
    count: 0,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
};
const origin = 'https://synthetic.invalid',
    key = 'a'.repeat(43),
    path = '/v1/playlists/synthetic/catalog?kind=movie&limit=40';
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

describe('advertised post-authorization catalogue fence', () => {
    jest.setTimeout(30_000);
    it.each([
        ['revoked', 'page'],
        ['source', 'page'],
        ['cancel', 'page'],
        ['revoked', 'artwork'],
        ['source', 'artwork'],
    ] as const)(
        'checks %s at the final asynchronous authorization boundary for %s',
        (change, request) =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(source, { keepPayload: false });
                const store = new DevicePairingStore(storage.database.sqlite);
                const invite = store.invite(origin, true);
                if (!invite) throw new Error('fixture invite failed');
                expect(
                    store.registerCloudflareDevice(
                        invite.inviteId,
                        origin,
                        'TV',
                        key
                    )
                ).toBe('active');
                const start = deferred(),
                    release = deferred();
                const transport = new StubHttpClient();
                transport.queueResponse([
                    {
                        stream_id: 42,
                        name: 'Synthetic protected title',
                        category_id: '1',
                    },
                ]);
                transport.queueResponse([
                    { category_id: '1', category_name: 'Synthetic' },
                ]);
                let checks = 0,
                    delay = true;
                const app = createWebBackendApp({
                    storage,
                    httpClient: transport,
                    resolveHostname: resolvePublicHost,
                    accessToken: 'synthetic-token',
                    hostedMode: 'cloudflare',
                    devicePairingEnabled: true,
                    cloudflareAccess: async (req) => {
                        if (
                            req.headers.authorization !==
                            'Bearer signed-fixture'
                        )
                            return false;
                        if (
                            'originalUrl' in req &&
                            typeof req.originalUrl === 'string' &&
                            req.originalUrl.includes('/catalog') &&
                            ++checks === 2 &&
                            delay
                        ) {
                            start.resolve();
                            await release.promise;
                        }
                        return true;
                    },
                });
                await withServer(app, async (url) => {
                    const id = storage.database.instanceId,
                        etag = storage.revisions.etag('synthetic');
                    const h = {
                        Authorization: 'Bearer signed-fixture',
                        'X-IPTVnator-Device-Key': key,
                        'X-IPTVnator-Instance-Id': id,
                        'If-Match': etag,
                    };
                    const { capabilities } = await (
                        await fetch(url + '/v1/instance')
                    ).json();
                    expect(capabilities).toContain(
                        'xtream-catalogue-fenced-v1'
                    );
                    expect(capabilities).toContain(
                        'xtream-catalogue-warm-artwork-v1'
                    );
                    const abort = new AbortController();
                    const lookup =
                        request === 'artwork'
                            ? '&ids=' +
                              encodeURIComponent(JSON.stringify(['42']))
                            : '';
                    const pending = fetch(url + path + lookup, {
                        headers: h,
                        signal: abort.signal,
                    });
                    try {
                        await start.promise;
                        if (change === 'revoked') {
                            const row = storage.database.sqlite
                                .prepare(
                                    'SELECT id FROM server_paired_devices WHERE cloudflare=1'
                                )
                                .get() as { id: string };
                            expect(store.revoke(row.id, true)).toBe(true);
                        } else if (change === 'source') {
                            storage.playlists.upsert(
                                { ...source, password: 'rotated' },
                                { keepPayload: false }
                            );
                            storage.revisions.bump('synthetic');
                        } else {
                            abort.abort();
                            await expect(pending).rejects.toMatchObject({
                                name: 'AbortError',
                            });
                        }
                    } finally {
                        delay = false;
                        release.resolve();
                    }
                    if (change === 'cancel') {
                        // Other consumers can still use the completed shared index.
                        const fresh = await fetch(url + path, { headers: h });
                        expect(fresh.status).toBe(200);
                        expect(transport.requests).toHaveLength(2);
                    } else {
                        const result = await pending;
                        expect(result.status).toBe(
                            change === 'revoked' ? 403 : 412
                        );
                        expect(await result.text()).not.toContain(
                            'Synthetic protected title'
                        );
                    }
                });
            })
    );
    it('rechecks legacy Access identity when a browser has no device bearer', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse([
                { stream_id: 1, name: 'Synthetic title' },
            ]);
            transport.queueResponse([]);
            const access = jest.fn().mockResolvedValue(true);
            const app = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
                devicePairingEnabled: true,
                cloudflareAccess: access,
            });
            await withServer(app, async (url) => {
                const headers = {
                    'X-IPTVnator-Instance-Id': storage.database.instanceId,
                    'If-Match': storage.revisions.etag('synthetic'),
                };
                const read = () => fetch(url + path, { headers });
                expect((await read()).status).toBe(200);
                expect(access).toHaveBeenCalledTimes(2);
                access.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
                expect((await read()).status).toBe(403);
                expect(access).toHaveBeenCalledTimes(4);
            });
        }));

    it('does not advertise the fence without authenticated storage', () =>
        withTempStorage(async (storage) => {
            await withServer(createWebBackendApp({ storage }), async (url) => {
                const body = await (await fetch(url + '/v1/instance')).json();
                expect(body.capabilities).not.toContain(
                    'xtream-catalogue-fenced-v1'
                );
                expect(body.capabilities).not.toContain(
                    'xtream-catalogue-warm-artwork-v1'
                );
                expect(body.capabilities).toContain('xtream-catalogue-v1');
            });
        }));
    it('measures cold worker and warm authenticated bounded 40-item page requests for 10k synthetic rows', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(
                Array.from({ length: 10000 }, (_, i) => ({
                    stream_id: i + 1,
                    name: 'Synthetic ' + (i + 1),
                    category_id: '1',
                }))
            );
            transport.queueResponse([
                { category_id: '1', category_name: 'Synthetic' },
            ]);
            const app = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
            });
            await withServer(app, async (url) => {
                const h = {
                    Authorization: 'Bearer synthetic-token',
                    'X-IPTVnator-Instance-Id': storage.database.instanceId,
                    'If-Match': storage.revisions.etag('synthetic'),
                };
                const measure = async (page: number) => {
                    const start = performance.now();
                    const r = await fetch(
                        url + path + '&sort=provider&page=' + page,
                        { headers: h }
                    );
                    const raw = await r.text(),
                        elapsed = performance.now() - start;
                    expect(r.status).toBe(200);
                    expect(Buffer.byteLength(raw)).toBeLessThan(64 * 1024);
                    const data = JSON.parse(raw);
                    expect(data.total).toBe(10000);
                    expect(data.items).toHaveLength(40);
                    expect(data.items[0].stream_id).toBe(page * 40 + 1);
                    expect(data.sourceEtag).toBe(h['If-Match']);
                    return elapsed;
                };
                const cold = await measure(0);
                expect(transport.requests).toHaveLength(2);
                const warm = [];
                for (let i = 1; i <= 5; i++) warm.push(await measure(i));
                expect(transport.requests).toHaveLength(2);
                warm.sort((a, b) => a - b);
                console.log(
                    'Synthetic 10k actual authenticated page: cold ' +
                        Math.round(cold) +
                        'ms (2 provider calls), warm median ' +
                        warm[2].toFixed(1) +
                        'ms (0 additional provider calls); 40 rows/page.'
                );
            });
        }));
});
