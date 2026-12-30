import express from 'express';
import { DevicePairingStore } from './device-pairing-store';
import { createWebBackendApp } from '../web-backend-app';
import {
    StubHttpClient,
    resolvePublicHost,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage, m3uDocument } from './server-storage.spec-helpers';
import type {
    ProviderTransportOptions,
    WebBackendHttpResponse,
} from '../validated-http-client';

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
const path =
    '/v1/playlists/synthetic/provider-meta?action=get_series_info&mediaId=42';
const response = {
    info: {
        name: 'Synthetic series',
        cover: 'https://art.invalid/cover.png',
        password: 'synthetic-secret',
    },
    episodes: {
        1: [
            {
                id: '73',
                container_extension: 'mp4',
                direct_source:
                    'https://provider.invalid/movie/synthetic-user/synthetic-secret/73.mp4',
            },
        ],
    },
};
const headers = (instance: string, tag: string) => ({
    Authorization: 'Bearer synthetic-token',
    'X-IPTVnator-Instance-Id': instance,
    'If-Match': tag,
});
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

describe('linked provider metadata: narrow authenticated series resume route', () => {
    it('uses one app HTTP hop, one stored provider request, never forwards arbitrary arguments or credentials in returned metadata', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.playlists.upsert(m3uDocument('m3u'), {
                keepPayload: false,
            });
            const transport = new StubHttpClient();
            transport.queueResponse(response);
            const app = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
            });
            await withServer(app, async (url) => {
                const instance = storage.database.instanceId,
                    tag = storage.revisions.etag('synthetic');
                const h = headers(instance, tag);
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities
                ).toContain('xtream-linked-provider-meta-v1');
                expect((await fetch(url + path)).status).toBe(401);
                expect(
                    (
                        await fetch(url + path, {
                            headers: headers('wrong', tag),
                        })
                    ).status
                ).toBe(409);
                expect(
                    (
                        await fetch(url + path, {
                            headers: headers(instance, '*'),
                        })
                    ).status
                ).toBe(412);
                for (const query of [
                    '?action=get_series_info&mediaId=42&username=other',
                    '?action=get_series_info&mediaId=../42',
                    '?action=get_series_info&mediaId=42&mediaId=43',
                    '?action=get_short_epg&mediaId=42&limit=999',
                    '?action=get_account_info',
                    '?action=get_vod_streams',
                ]) {
                    expect(
                        (
                            await fetch(
                                url +
                                    '/v1/playlists/synthetic/provider-meta' +
                                    query,
                                { headers: h }
                            )
                        ).status
                    ).toBe(400);
                }
                expect(
                    (
                        await fetch(
                            url + path.replace('/synthetic/', '/m3u/'),
                            {
                                headers: headers(
                                    instance,
                                    storage.revisions.etag('m3u')
                                ),
                            }
                        )
                    ).status
                ).toBe(400);
                expect(transport.requests).toHaveLength(0);
                const result = await fetch(url + path, { headers: h });
                expect(result.status).toBe(200);
                expect(result.headers.get('cache-control')).toBe('no-store');
                const text = await result.text();
                expect(text).not.toContain('synthetic-secret');
                expect(text).not.toContain('synthetic-user');
                expect(JSON.parse(text)).toEqual({
                    action: 'get_series_info',
                    payload: {
                        info: {
                            name: 'Synthetic series',
                            cover: 'https://art.invalid/cover.png',
                        },
                        episodes: {
                            1: [{ id: '73', container_extension: 'mp4' }],
                        },
                    },
                });
                expect(transport.requests).toHaveLength(1);
                expect(transport.requests[0]).toMatchObject({
                    url: 'https://provider.invalid/player_api.php',
                    params: {
                        action: 'get_series_info',
                        series_id: '42',
                        username: 'synthetic-user',
                        password: 'synthetic-secret',
                    },
                });
            });
        }));
    it('concurrent delayed requests do not block profile/instance reads; source replacement discards stale series result', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const start = deferred(),
                release = deferred();
            let count = 0;
            const transport = {
                async get<T>(
                    _url: string,
                    options: ProviderTransportOptions = {}
                ): Promise<WebBackendHttpResponse<T>> {
                    count++;
                    if (count === 3) start.resolve();
                    await release.promise;
                    options.signal?.throwIfAborted();
                    return {
                        data: response as T,
                        status: 200,
                        statusText: 'OK',
                        headers: {},
                    };
                },
            };
            await withServer(
                createWebBackendApp({
                    storage,
                    httpClient: transport,
                    resolveHostname: resolvePublicHost,
                    accessToken: 'synthetic-token',
                }),
                async (url) => {
                    const instance = storage.database.instanceId,
                        tag = storage.revisions.etag('synthetic'),
                        h = headers(instance, tag);
                    const pending = Array.from({ length: 3 }, () =>
                        fetch(url + path, { headers: h })
                    );
                    try {
                        await start.promise;
                        expect((await fetch(url + '/v1/instance')).status).toBe(
                            200
                        );
                        expect(
                            (await fetch(url + '/v1/profiles', { headers: h }))
                                .status
                        ).toBe(200);
                        expect(
                            (
                                await fetch(url + '/v1/playlists/synthetic', {
                                    method: 'PUT',
                                    headers: {
                                        ...h,
                                        'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({
                                        ...source,
                                        password: 'changed-synthetic-secret',
                                    }),
                                })
                            ).status
                        ).toBe(200);
                    } finally {
                        release.resolve();
                    }
                    for (const result of await Promise.all(pending)) {
                        expect(result.status).toBe(412);
                        expect(await result.text()).not.toContain('episodes');
                    }
                }
            );
        }));
    it('aborts pending provider work when requester disconnects and does not break health', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const started = deferred(),
                canceled = deferred();
            const transport = {
                async get<T>(
                    _url: string,
                    options: ProviderTransportOptions = {}
                ): Promise<WebBackendHttpResponse<T>> {
                    started.resolve();
                    await new Promise<void>((resolve) => {
                        if (options.signal?.aborted) resolve();
                        else
                            options.signal?.addEventListener(
                                'abort',
                                () => resolve(),
                                { once: true }
                            );
                    });
                    canceled.resolve();
                    options.signal?.throwIfAborted();
                    throw new Error('expected cancellation');
                },
            };
            await withServer(
                createWebBackendApp({
                    storage,
                    httpClient: transport,
                    resolveHostname: resolvePublicHost,
                    accessToken: 'synthetic-token',
                }),
                async (url) => {
                    const abort = new AbortController();
                    const pending = fetch(url + path, {
                        headers: headers(
                            storage.database.instanceId,
                            storage.revisions.etag('synthetic')
                        ),
                        signal: abort.signal,
                    });
                    await started.promise;
                    abort.abort();
                    await expect(pending).rejects.toMatchObject({
                        name: 'AbortError',
                    });
                    await canceled.promise;
                    expect((await fetch(url + '/health')).status).toBe(200);
                }
            );
        }));
    it.each(['get_series_info', 'get_vod_info'])(
        'requires active Cloudflare device; rejects other revoked device and discards an in-flight %s result after revocation',
        (action) =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(source, { keepPayload: false });
                const origin = 'https://synthetic.invalid';
                const vod = path.replace('get_series_info', action);
                const store = new DevicePairingStore(storage.database.sqlite);
                const key = 'a'.repeat(43),
                    other = 'b'.repeat(43);
                expect(
                    store.registerCloudflareDevice(
                        store.invite(origin, true)!.inviteId,
                        origin,
                        'TV',
                        key
                    )
                ).toBe('active');
                const start = deferred(),
                    release = deferred();
                let count = 0;
                const transport = {
                    async get<T>(): Promise<WebBackendHttpResponse<T>> {
                        count++;
                        start.resolve();
                        await release.promise;
                        return {
                            data: (action === 'get_series_info'
                                ? response
                                : {
                                      movie_data: {
                                          stream_id: 42,
                                          direct_source:
                                              'https://media.invalid/movie.mp4?token=fixture',
                                      },
                                  }) as T,
                            status: 200,
                            statusText: 'OK',
                            headers: {},
                        };
                    },
                };
                const app = createWebBackendApp({
                    storage,
                    httpClient: transport,
                    resolveHostname: resolvePublicHost,
                    accessToken: 'synthetic-token',
                    hostedMode: 'cloudflare',
                    devicePairingEnabled: true,
                    cloudflareAccess: async (req) =>
                        req.headers.authorization === 'Bearer signed-fixture',
                });
                await withServer(app, async (url) => {
                    const base = {
                        ...headers(
                            storage.database.instanceId,
                            storage.revisions.etag('synthetic')
                        ),
                        Authorization: 'Bearer signed-fixture',
                    };
                    expect(
                        (
                            await fetch(url + vod, {
                                headers: {
                                    ...base,
                                    'X-IPTVnator-Device-Key': other,
                                },
                            })
                        ).status
                    ).toBe(403);
                    const stale = await fetch(url + vod, {
                        headers: {
                            ...base,
                            'X-IPTVnator-Device-Key': key,
                            'X-IPTVnator-Instance-Id': 'previous-instance',
                        },
                    });
                    expect(stale.status).toBe(409);
                    expect(await stale.json()).toMatchObject({
                        code: 'instance_changed',
                    });
                    expect(count).toBe(0);
                    const pending = fetch(url + vod, {
                        headers: { ...base, 'X-IPTVnator-Device-Key': key },
                    });
                    try {
                        await start.promise;
                        const id = storage.database.sqlite
                            .prepare(
                                'SELECT id FROM server_paired_devices WHERE cloudflare=1'
                            )
                            .get() as { id: string };
                        expect(store.revoke(id.id, true)).toBe(true);
                    } finally {
                        release.resolve();
                    }
                    const revoked = await pending;
                    expect(revoked.status).toBe(403);
                    expect(await revoked.text()).not.toContain('token=fixture');
                    expect(
                        (
                            await fetch(url + vod, {
                                headers: {
                                    ...base,
                                    'X-IPTVnator-Device-Key': key,
                                },
                            })
                        ).status
                    ).toBe(403);
                    expect(count).toBe(1);
                });
            })
    );
    it('checks public identity and fetches each detail with one authenticated metadata request', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(response);
            transport.queueResponse(response);
            const api = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
            });
            const requests: string[] = [];
            const app = express()
                .use((req, _res, next) => {
                    requests.push(req.originalUrl);
                    next();
                })
                .use(api);
            await withServer(app, async (url) => {
                const instance = storage.database.instanceId;
                const tag = storage.revisions.etag('synthetic');
                const identity = await fetch(url + '/v1/instance');
                expect(identity.status).toBe(200);
                expect((await identity.json()).instanceId).toBe(instance);
                const read = async () => {
                    const result = await fetch(url + path, {
                        headers: headers(instance, tag),
                    });
                    expect(result.status).toBe(200);
                    return result.json();
                };
                const first = await read();
                expect(requests).toEqual(['/v1/instance', path]);
                requests.length = 0;
                expect(await read()).toEqual(first);
                expect(requests).toEqual([path]);
                expect(transport.requests).toHaveLength(2);
            });
        }));
});

describe('linked provider metadata route boundary', () => {
    it('rejects invalid stored provider URLs before contacting the provider', () =>
        withTempStorage(async (storage) => {
            const transport = new StubHttpClient();
            const app = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
            });
            await withServer(app, async (url) => {
                for (const serverUrl of [
                    'invalid',
                    'ftp://provider.invalid',
                    'https://fixture@provider.invalid',
                ]) {
                    storage.playlists.upsert(
                        { ...source, serverUrl },
                        { keepPayload: false }
                    );
                    const result = await fetch(url + path, {
                        headers: headers(
                            storage.database.instanceId,
                            storage.revisions.etag(source._id)
                        ),
                    });
                    expect(result.status).toBe(400);
                    expect(await result.json()).toMatchObject({
                        code: 'unsupported_catalogue',
                    });
                }
                expect(transport.requests).toHaveLength(0);
            });
        }));

    it('retains only an exact requested direct-only movie signed playback address, without exposing account credentials or other signed metadata', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            const direct = 'https://media.invalid/movie.mp4?token=fixture';
            const reply = (url: string, id = 42) => ({
                movie_data: { stream_id: id, direct_source: url },
                info: {
                    cover: direct,
                    direct_source: direct,
                    password: source.password,
                },
            });
            for (const value of [
                reply(direct),
                { stream_id: '42', direct_source: direct },
                { stream_id: '43', direct_source: direct },
                reply(direct, 43),
                reply(
                    'https://media.invalid/synthetic%2Dsecret/movie?token=fixture'
                ),
                reply(
                    'https://media.invalid/movie?token=prefix-synthetic-secret'
                ),
                reply('https://media.invalid/movie?token=synthetic%252Dsecret'),
                reply(
                    'https://media.invalid/movie?token=fixture&password=other'
                ),
                reply('https://user:secret@media.invalid/movie?token=fixture'),
                reply(direct),
            ])
                transport.queueResponse(value);
            const app = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
                accessToken: 'synthetic-token',
            });
            await withServer(app, async (url) => {
                const h = headers(
                    storage.database.instanceId,
                    storage.revisions.etag('synthetic')
                );
                const vod = path.replace('get_series_info', 'get_vod_info');
                expect((await fetch(url + vod)).status).toBe(401);
                const result = await fetch(url + vod, { headers: h });
                expect(result.status).toBe(200);
                expect(await result.json()).toEqual({
                    action: 'get_vod_info',
                    payload: {
                        movie_data: { stream_id: 42, direct_source: direct },
                        info: {},
                    },
                });
                const flat = await fetch(url + vod, { headers: h });
                expect(await flat.json()).toEqual({
                    action: 'get_vod_info',
                    payload: { stream_id: '42', direct_source: direct },
                });
                for (let i = 0; i < 7; i++) {
                    const rejected = await fetch(url + vod, { headers: h });
                    expect(rejected.status).toBe(200);
                    const text = await rejected.text();
                    expect(text).not.toContain('direct_source');
                    expect(text).not.toContain('synthetic-secret');
                    expect(text).not.toContain('synthetic-user');
                }
                const series = await fetch(url + path, { headers: h });
                expect(await series.text()).not.toContain('direct_source');
                expect(transport.requests).toHaveLength(10);
                expect(
                    transport.requests.every(
                        (request) =>
                            request.url ===
                            'https://provider.invalid/player_api.php'
                    )
                ).toBe(true);
            });
        }));
    it('allows only exact metadata args, strips embedded credentials and caps reply size', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const { createLinkedProviderMetaRouter } =
                await import('./linked-provider-meta-router');
            const { storageErrorHandler } =
                await import('./storage-route-errors');
            const fetchMeta = jest.fn().mockResolvedValue({
                count: 1,
                raw: source.password,
                padded: '  https://art.invalid/cover?token=fixture  ',
                good: 'https://art.invalid/image.png?size=small',
                userInfo: 'https://user:secret@art.invalid/image.png',
                query: 'https://art.invalid/image.png?token=secret',
                queryValue: 'https://art.invalid/image.png?item=synthetic-user',
                escapedPath: 'https://art.invalid/synthetic%2Dsecret/image.png',
                invalidUrl: 'https://',
                malformedEscape: 'https://art.invalid/%ZZ/image.png',
            });
            const app = express()
                .use(
                    '/v1',
                    createLinkedProviderMetaRouter(
                        storage,
                        fetchMeta,
                        async () => true
                    )
                )
                .use(storageErrorHandler(jest.fn()));
            await withServer(app, async (url) => {
                const base = url + '/v1/playlists/synthetic/provider-meta';
                const h = headers(
                    storage.database.instanceId,
                    storage.revisions.etag('synthetic')
                );
                const invalid = [
                    '?action=get_live_categories&mediaId=42',
                    '?action=get_short_epg&mediaId=0',
                    '?action=get_series_info',
                    '?action=get_series_info&mediaId=1234567890123456',
                    '?action=get_series_info&action=get_vod_info&mediaId=1',
                ];
                for (const q of invalid) {
                    const result = await fetch(base + q, { headers: h });
                    expect(result.status).toBe(400);
                    expect(await result.json()).toMatchObject({
                        code: 'invalid_metadata_query',
                    });
                }
                const missing = await fetch(
                    base.replace('/synthetic/', '/missing/') +
                        '?action=get_live_categories',
                    { headers: h }
                );
                expect(missing.status).toBe(404);
                expect(await missing.json()).toMatchObject({
                    code: 'playlist_missing',
                });
                expect(fetchMeta).not.toHaveBeenCalled();
                const category = await fetch(
                    base + '?action=get_live_categories',
                    { headers: h }
                );
                expect(category.status).toBe(200);
                expect(await category.json()).toEqual({
                    action: 'get_live_categories',
                    payload: {
                        count: 1,
                        good: 'https://art.invalid/image.png?size=small',
                    },
                });
                expect(fetchMeta).toHaveBeenLastCalledWith(
                    expect.objectContaining({ username: source.username }),
                    { action: 'get_live_categories' },
                    expect.any(AbortSignal)
                );
                const epg = await fetch(
                    base + '?action=get_short_epg&mediaId=42',
                    { headers: h }
                );
                expect(epg.status).toBe(200);
                await epg.text();
                expect(fetchMeta).toHaveBeenLastCalledWith(
                    expect.any(Object),
                    { action: 'get_short_epg', stream_id: '42', limit: '12' },
                    expect.any(AbortSignal)
                );
                fetchMeta.mockResolvedValueOnce({
                    oversized: 'x'.repeat(16 * 1024 * 1024),
                });
                const oversized = await fetch(
                    base + '?action=get_live_categories',
                    { headers: h }
                );
                expect(oversized.status).toBe(502);
                expect(await oversized.json()).toMatchObject({
                    code: 'metadata_too_large',
                });
            });
        }));
});
