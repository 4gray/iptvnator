import express from 'express';
import { Readable } from 'node:stream';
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
    WebBackendHttpClient,
} from '../validated-http-client';
import type { XtreamCataloguePage } from '@iptvnator/shared/interfaces';
import { MAX_CATALOGUE_ROWS } from './catalogue-row';
import type { ServerStorage } from './server-storage';

// These HTTP integration tests start real tsx/SQLite workers (up to eight
// per test). Under parallel CI load, a 5s Jest timeout may abandon a live
// callback before it closes the shared test database, corrupting the next
// fixture. Keep the timeout local and bounded; do not shorten worker tests.
jest.setTimeout(30_000);

const source = {
    _id: 'synthetic',
    title: 'Synthetic source',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic-user',
    password: 'synthetic-secret',
    userAgent: 'Synthetic TV test agent',
    count: 0,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
};
const auth = (instance: string) => ({
    Authorization: 'Bearer synthetic-token',
    'x-iptvnator-instance-id': instance,
});
const list = Array.from({ length: 123 }, (_, i) => ({
    stream_id: i + 1,
    name: i === 0 ? 'Café Surprise' : `Synthetic ${i + 1}`,
    added: 1700000000 + i,
    category_id: i % 2 ? '2' : '1',
    plot: 'omit this',
    cast: 'omit this',
    direct_source:
        'https://provider.invalid/movie/synthetic-user/synthetic-secret/1.mp4',
    password: 'synthetic-secret',
    stream_icon:
        i === 0
            ? 'https://provider.invalid/art?username=synthetic-user&password=synthetic-secret'
            : 'https://art.invalid/poster.png',
    container_extension: 'mp4',
}));
const categories = [
    { category_id: '1', category_name: 'Synthetic A' },
    { category_id: '2', category_name: 'Synthetic B' },
];
function app(storage: ServerStorage | null, transport: WebBackendHttpClient) {
    return createWebBackendApp({
        storage,
        httpClient: transport,
        resolveHostname: resolvePublicHost,
        accessToken: 'synthetic-token',
    });
}
const path = '/v1/playlists/synthetic/catalog';
async function sourceTag(url: string, instance: string, id = 'synthetic') {
    const source = await fetch(url + '/v1/playlists/' + id, {
        headers: auth(instance),
    });
    const tag = source.headers.get('etag') ?? '';
    await source.arrayBuffer();
    return tag;
}
async function request(url: string, instance: string, query = '') {
    return fetch(url + path + query, {
        headers: {
            ...auth(instance),
            'If-Match': await sourceTag(url, instance),
        },
    });
}
async function page(url: string, instance: string, query = '') {
    const response = await request(url, instance, query);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const result = (await response.json()) as XtreamCataloguePage;
    expect(result.sourceEtag).toBe(await sourceTag(url, instance));
    return result;
}

describe('stored Xtream catalogue HTTP boundary', () => {
    it('advertises only with storage, requires auth+instance, validates every query before outbound work, and serves bounded FTS/category/sort pages', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.playlists.upsert(m3uDocument('m3u'), {
                keepPayload: false,
            });
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            await withServer(app(storage, transport), async (url) => {
                const instance = storage.database.instanceId;
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities
                ).toContain('xtream-catalogue-v1');
                expect((await fetch(url + path)).status).toBe(401);
                expect(
                    (
                        await fetch(url + path, {
                            headers: {
                                Authorization: 'Bearer synthetic-token',
                            },
                        })
                    ).status
                ).toBe(409);
                expect((await request(url, 'wrong')).status).toBe(409);
                for (const query of [
                    '?limit=101',
                    '?page=-1',
                    '?page=1.1',
                    '?kind=episode',
                    '?sort=unknown',
                    '?q=x&q=y',
                    '?url=https://provider.invalid',
                    '?refresh=true',
                    '?ids=%5B%5D',
                    '?ids=%5B1%5D',
                    '?ids=%5B%22x%22,%22x%22%5D',
                    '?category=' + 'a'.repeat(129),
                ])
                    expect((await request(url, instance, query)).status).toBe(
                        400
                    );
                expect(
                    (
                        await fetch(url + '/v1/playlists/m3u/catalog', {
                            headers: {
                                ...auth(instance),
                                'If-Match': await sourceTag(
                                    url,
                                    instance,
                                    'm3u'
                                ),
                            },
                        })
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(url + '/v1/playlists/missing/catalog', {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(404);
                expect(transport.requests).toHaveLength(0);
                const first = await page(url, instance, '?sort=provider');
                const second = await page(
                    url,
                    instance,
                    '?sort=provider&page=1'
                );
                expect(first.total).toBe(123);
                expect(first.items).toHaveLength(40);
                expect(second.items).toHaveLength(40);
                expect(second.items[0].stream_id).toBe(41);
                expect(first.revision).toBe(second.revision);
                expect(first.categories).toEqual([
                    { id: '1', name: 'Synthetic A' },
                    { id: '2', name: 'Synthetic B' },
                ]);
                expect(first.items[0]).toMatchObject({
                    stream_id: 1,
                    name: 'Café Surprise',
                    container_extension: 'mp4',
                });
                expect(JSON.stringify(first)).not.toMatch(
                    /synthetic-secret|synthetic-user|direct_source|omit this/
                );
                expect(first.items[0].stream_icon).toBeUndefined();
                expect(first.items[1].stream_icon).toBe(
                    'https://art.invalid/poster.png'
                );
                const exact = await page(
                    url,
                    instance,
                    '?ids=' +
                        encodeURIComponent(JSON.stringify(['1', '42'])) +
                        '&sort=provider'
                );
                expect(exact.lookup).toBe(true);
                expect(exact.items.map((row) => row.stream_id)).toEqual([
                    1, 42,
                ]);
                expect(exact.items[0].stream_icon).toBeUndefined();
                const search = await page(url, instance, '?q=cafe+sur');
                expect(search.total).toBe(1);
                expect(search.items[0].stream_id).toBe(1);
                expect(
                    (await page(url, instance, '?q=%22%20OR%20*')).total
                ).toBe(0);
                expect(
                    (await page(url, instance, '?q=synthetic&category=2')).total
                ).toBe(61);
                expect(
                    (await page(url, instance, '?sort=recent')).items[0]
                        .stream_id
                ).toBe(123);
                expect(
                    (await page(url, instance, '?sort=title')).items
                        .slice(0, 3)
                        .map((row) => row.name)
                ).toEqual(['Café Surprise', 'Synthetic 2', 'Synthetic 3']);
                expect(
                    (await page(url, instance, '?page=1000000')).items
                ).toEqual([]);
                expect(transport.requests).toHaveLength(2);
                expect(transport.requests[0]).toMatchObject({
                    url: 'https://provider.invalid/player_api.php',
                    params: {
                        username: source.username,
                        password: source.password,
                        action: 'get_vod_streams',
                    },
                    headers: { 'User-Agent': source.userAgent },
                });
            });
            await withServer(app(null, new StubHttpClient()), async (url) => {
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities ?? []
                ).not.toContain('xtream-catalogue-v1');
            });
        }));
    it('coalesces requests, uses separate kind indexes, retains exact-source stale cache on failed refresh, and never returns cache after credential replacement', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            await withServer(app(storage, transport), async (url) => {
                const id = storage.database.instanceId;
                const [a, b] = await Promise.all([
                    page(url, id, '?page=0'),
                    page(url, id, '?page=1'),
                ]);
                expect(a.revision).toBe(b.revision);
                expect(transport.requests).toHaveLength(2);
                storage.playlists.upsert(
                    { ...source, lastUsage: 'different metadata' },
                    { keepPayload: false }
                );
                expect((await page(url, id)).revision).toBe(a.revision);
                expect(transport.requests).toHaveLength(2);
                transport.queueFailure(503);
                const stale = await page(url, id, '?refresh=1');
                expect(stale.stale).toBe(true);
                expect(stale.revision).toBe(a.revision);
                storage.playlists.upsert(
                    { ...source, password: 'another-secret' },
                    { keepPayload: false }
                );
                transport.queueFailure(503);
                expect((await request(url, id)).status).toBe(502);
                transport.queueResponse([
                    { stream_id: 900, name: 'Replacement account' },
                ]);
                transport.queueResponse(categories);
                const next = await page(url, id);
                expect(next.items).toHaveLength(1);
                expect(next.items[0].name).toBe('Replacement account');
                expect(next.revision).not.toBe(a.revision);
                transport.queueResponse([
                    {
                        series_id: 7,
                        name: 'Synthetic series',
                        last_modified: 1700000001,
                    },
                ]);
                transport.queueResponse(categories);
                expect(
                    (await page(url, id, '?kind=series')).items[0].series_id
                ).toBe(7);
                transport.queueResponse([
                    { stream_id: 88, name: 'Synthetic channel' },
                ]);
                transport.queueResponse(categories);
                expect(
                    (await page(url, id, '?kind=live')).items[0].stream_id
                ).toBe(88);
                expect(
                    transport.requests
                        .slice(-4)
                        .map((row) => row.params?.action)
                ).toEqual([
                    'get_series',
                    'get_series_categories',
                    'get_live_streams',
                    'get_live_categories',
                ]);
            });
        }));
    it.each(['repoint', 'remove', 'recreate'] as const)(
        'rejects an old source response after %s during a coalesced download',
        (change) =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(source, { keepPayload: false });
                let release!: () => void, started!: () => void;
                const gate = new Promise<void>((resolve) => {
                        release = resolve;
                    }),
                    seen = new Promise<void>((resolve) => {
                        started = resolve;
                    });
                let requests = 0;
                const transport: WebBackendHttpClient = {
                    async get<T>(
                        _url: string,
                        options?: ProviderTransportOptions
                    ): Promise<WebBackendHttpResponse<T>> {
                        requests++;
                        if (requests === 1) {
                            started();
                            await gate;
                        }
                        return {
                            data: (options?.params?.action.endsWith(
                                'categories'
                            )
                                ? categories
                                : [
                                      {
                                          stream_id: 1,
                                          name: 'Old account title',
                                      },
                                  ]) as T,
                            status: 200,
                            headers: {},
                        };
                    },
                };
                await withServer(app(storage, transport), async (url) => {
                    const id = storage.database.instanceId;
                    const first = request(url, id);
                    await seen;
                    if (change === 'repoint')
                        storage.playlists.upsert(
                            { ...source, username: 'replacement-user' },
                            { keepPayload: false }
                        );
                    else {
                        storage.playlists.delete(source._id);
                        if (change === 'recreate')
                            storage.playlists.upsert(source, {
                                keepPayload: false,
                            });
                    }
                    release();
                    const old = await first;
                    expect(old.status).toBe(409);
                    expect(await old.text()).not.toContain('Old account title');
                    expect(requests).toBe(1);
                });
            })
    );
    it('rejects oversized or malformed provider responses without serving a partial index', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(
                new Array(MAX_CATALOGUE_ROWS + 1).fill(null)
            );
            transport.queueResponse([]);
            await withServer(app(storage, transport), async (url) => {
                expect(
                    (await request(url, storage.database.instanceId)).status
                ).toBe(502);
            });
        }));

    it('aborts a superseded build when the same stored source is repointed and a new query starts', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            let start!: () => void;
            const seen = new Promise<void>((resolve) => {
                start = resolve;
            });
            let aborted = false;
            const transport: WebBackendHttpClient = {
                async get<T>(
                    _url: string,
                    options?: ProviderTransportOptions
                ): Promise<WebBackendHttpResponse<T>> {
                    if (options?.params?.username === source.username) {
                        start();
                        await new Promise<void>((_, reject) =>
                            options.signal!.addEventListener(
                                'abort',
                                () => {
                                    aborted = true;
                                    reject(new Error('cancelled'));
                                },
                                { once: true }
                            )
                        );
                    }
                    const data = options?.params?.action.endsWith('categories')
                        ? categories
                        : [{ stream_id: 42, name: 'Current account' }];
                    return { data: data as T, status: 200, headers: {} };
                },
            };
            await withServer(app(storage, transport), async (url) => {
                const id = storage.database.instanceId;
                const old = request(url, id);
                await seen;
                storage.playlists.upsert(
                    { ...source, username: 'replacement-user' },
                    { keepPayload: false }
                );
                const current = await page(url, id);
                expect(current.items[0].name).toBe('Current account');
                expect((await old).status).toBe(409);
                expect(aborted).toBe(true);
            });
        }));
    it('bounds concurrent downloads and evicts least recently used indexes without leaking data', () =>
        withTempStorage(async (storage) => {
            for (let i = 0; i < 8; i++)
                storage.playlists.upsert(
                    {
                        ...source,
                        _id: `source-${i}`,
                        username: `synthetic-user-${i}`,
                    },
                    { keepPayload: false }
                );
            let release!: () => void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let arrived = 0;
            let ready!: () => void;
            const both = new Promise<void>((resolve) => {
                ready = resolve;
            });
            const calls: string[] = [];
            const transport: WebBackendHttpClient = {
                async get<T>(
                    _url: string,
                    options?: ProviderTransportOptions
                ): Promise<WebBackendHttpResponse<T>> {
                    const user = options?.params?.username ?? '';
                    const action = options?.params?.action ?? '';
                    if (action === 'get_vod_streams') {
                        calls.push(user);
                        if (calls.length <= 2) {
                            if (++arrived === 2) ready();
                            await gate;
                        }
                    }
                    return {
                        data: (action.endsWith('categories')
                            ? categories
                            : [
                                  {
                                      stream_id: 1,
                                      name:
                                          'Synthetic title for ' +
                                          user.slice(-1),
                                  },
                              ]) as T,
                        status: 200,
                        headers: {},
                    };
                },
            };
            await withServer(app(storage, transport), async (url) => {
                const get = async (i: number) =>
                    fetch(url + `/v1/playlists/source-${i}/catalog`, {
                        headers: {
                            ...auth(storage.database.instanceId),
                            'If-Match': await sourceTag(
                                url,
                                storage.database.instanceId,
                                `source-${i}`
                            ),
                        },
                    });
                const x = get(0),
                    y = get(1);
                try {
                    // Unexpected early HTTP errors must fail now, not hang the gate.
                    expect(await Promise.race([both, x, y])).toBeUndefined();
                    const refused = await get(2);
                    expect(refused.status).toBe(503);
                    expect(calls).toHaveLength(2);
                } finally {
                    release();
                    await Promise.allSettled([x, y]);
                }
                expect((await x).status).toBe(200);
                expect((await y).status).toBe(200);
                for (let i = 2; i < 6; i++)
                    expect((await get(i)).status).toBe(200);
                // Touch zero, then insert a seventh index; one must be evicted, not zero.
                expect((await get(0)).status).toBe(200);
                expect((await get(6)).status).toBe(200);
                expect(calls).toHaveLength(7);
                expect((await get(0)).status).toBe(200);
                expect(calls).toHaveLength(7);
                const restored = await get(1);
                expect(restored.status).toBe(200);
                expect((await restored.json()).items[0].name).toBe(
                    'Synthetic title for 1'
                );
                expect(calls).toHaveLength(8);
            });
        }));
    it('retains an unchanged index if a refresh returns entirely malformed titles', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            transport.queueResponse([
                null,
                { stream_id: 1, name: { invalid: true } },
            ]);
            transport.queueResponse(categories);
            await withServer(app(storage, transport), async (url) => {
                const id = storage.database.instanceId;
                const first = await page(url, id);
                const stale = await page(url, id, '?refresh=1');
                expect(stale.stale).toBe(true);
                expect(stale.revision).toBe(first.revision);
                expect(stale.total).toBe(first.total);
            });
        }));

    it('preserves private-network refusal and the configured streamed response byte limit', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const denied = new StubHttpClient();
            const guarded = createWebBackendApp({
                storage,
                accessToken: 'synthetic-token',
                httpClient: denied,
                allowPrivateNetworkTargets: false,
                resolveHostname: async () => ['127.0.0.1'],
            });
            await withServer(guarded, async (url) => {
                expect(
                    (await request(url, storage.database.instanceId)).status
                ).toBe(502);
                expect(denied.requests).toHaveLength(0);
            });
            const limited = new StubHttpClient();
            limited.queueResponse(
                Readable.from([Buffer.from(JSON.stringify(list))])
            );
            const bounded = createWebBackendApp({
                storage,
                accessToken: 'synthetic-token',
                httpClient: limited,
                resolveHostname: resolvePublicHost,
                maxProviderResponseBytes: 100,
            });
            await withServer(bounded, async (url) => {
                expect(
                    (await request(url, storage.database.instanceId)).status
                ).toBe(502);
                expect(limited.requests).toHaveLength(1);
            });
        }));

    it('queries an actual synthetic HTTP Xtream provider through the normal validated transport', () =>
        withTempStorage(async (storage) => {
            const provider = express();
            const requested: string[] = [];
            provider.get('/player_api.php', (req, res) => {
                if (
                    req.query.username !== source.username ||
                    req.query.password !== source.password ||
                    req.get('user-agent') !== source.userAgent
                ) {
                    res.sendStatus(401);
                    return;
                }
                requested.push(String(req.query.action));
                res.json(
                    req.query.action === 'get_vod_categories'
                        ? categories
                        : list
                );
            });
            await withServer(provider, async (providerUrl) => {
                storage.playlists.upsert(
                    { ...source, serverUrl: providerUrl },
                    { keepPayload: false }
                );
                const backend = createWebBackendApp({
                    storage,
                    accessToken: 'synthetic-token',
                    allowPrivateNetworkTargets: true,
                });
                await withServer(backend, async (url) => {
                    const result = await page(
                        url,
                        storage.database.instanceId,
                        '?q=cafe'
                    );
                    expect(result.total).toBe(1);
                    expect(result.items[0].name).toBe('Caf\u00e9 Surprise');
                    expect(requested).toEqual([
                        'get_vod_streams',
                        'get_vod_categories',
                    ]);
                });
            });
        }));

    it('requires an exact monotonic playlist generation and rejects A→B→A without relying on credential hashes', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            await withServer(app(storage, transport), async (url) => {
                const id = storage.database.instanceId,
                    original = await sourceTag(url, id);
                const get = (tag?: string) =>
                    fetch(url + path, {
                        headers: {
                            ...auth(id),
                            ...(tag ? { 'If-Match': tag } : {}),
                        },
                    });
                for (const tag of [
                    undefined,
                    '*',
                    original + ', ' + original,
                    'W/' + original,
                ])
                    expect((await get(tag)).status).toBe(412);
                expect(transport.requests).toHaveLength(0);
                const replace = async (password: string) => {
                    const response = await fetch(
                        url + '/v1/playlists/synthetic',
                        {
                            method: 'PUT',
                            headers: {
                                ...auth(id),
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ ...source, password }),
                        }
                    );
                    expect(response.ok).toBeTruthy();
                    return response.headers.get('etag');
                };
                const b = await replace('replacement-secret');
                expect(b).not.toBe(original);
                expect((await get(original)).status).toBe(412);
                expect(transport.requests).toHaveLength(0);
                const a2 = await replace(source.password);
                expect(a2).not.toBe(original);
                expect(a2).not.toBe(b);
                expect((await get(original)).status).toBe(412);
                expect(transport.requests).toHaveLength(0);
                const response = await get(a2!);
                expect(response.status).toBe(200);
                expect((await response.json()).sourceEtag).toBe(a2);
            });
        }));
    it('refuses publication after password-only A→B→A during an already admitted cold query', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            let started!: () => void, release!: () => void;
            const seen = new Promise<void>((resolve) => {
                    started = resolve;
                }),
                gate = new Promise<void>((resolve) => {
                    release = resolve;
                });
            const transport: WebBackendHttpClient = {
                async get<T>(
                    _url: string,
                    options?: ProviderTransportOptions
                ): Promise<WebBackendHttpResponse<T>> {
                    if (options?.params?.action === 'get_vod_streams') {
                        started();
                        await gate;
                    }
                    return {
                        data: (options?.params?.action.endsWith('categories')
                            ? categories
                            : list) as T,
                        status: 200,
                        headers: {},
                    };
                },
            };
            await withServer(app(storage, transport), async (url) => {
                const id = storage.database.instanceId,
                    original = await sourceTag(url, id);
                const pending = fetch(url + path, {
                    headers: { ...auth(id), 'If-Match': original },
                });
                await seen;
                for (const password of [
                    'replacement-secret',
                    source.password,
                ]) {
                    const response = await fetch(
                        url + '/v1/playlists/synthetic',
                        {
                            method: 'PUT',
                            headers: {
                                ...auth(id),
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ ...source, password }),
                        }
                    );
                    expect(response.ok).toBeTruthy();
                }
                expect(await sourceTag(url, id)).not.toBe(original);
                release();
                const old = await pending;
                expect(old.status).toBe(412);
                expect(await old.text()).not.toContain('Synthetic 123');
                const fresh = await page(url, id);
                expect(fresh.total).toBe(123);
            });
        }));
    it(
        'serves unrelated HTTP while a cold large catalogue builds and fences cancellation on source replacement',
        () =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(source, { keepPayload: false });
                const large = Array.from({ length: 100000 }, (_, i) => ({
                    stream_id: i + 1,
                    name: `Synthetic ${100000 - i}`,
                    category_id: '1',
                }));
                let admitted!: () => void;
                const started = new Promise<void>((resolve) => {
                    admitted = resolve;
                });
                const transport: WebBackendHttpClient = {
                    async get<T>(
                        _url: string,
                        options?: ProviderTransportOptions
                    ): Promise<WebBackendHttpResponse<T>> {
                        const replacement =
                            options?.params?.password !== source.password;
                        const category =
                            options?.params?.action.endsWith('categories');
                        if (category && !replacement) admitted();
                        return {
                            data: (category
                                ? categories
                                : replacement
                                  ? [{ stream_id: 900, name: 'Replacement' }]
                                  : large) as T,
                            status: 200,
                            headers: {},
                        };
                    },
                };
                let coldFinished = false;
                let healthWhileBuilding = false;
                const wrapper = express();
                wrapper.use((req, res, next) => {
                    if (req.path === path && !coldFinished)
                        res.once('finish', () => {
                            coldFinished = true;
                        });
                    if (req.path === '/health')
                        healthWhileBuilding = !coldFinished;
                    next();
                });
                wrapper.use(app(storage, transport));
                await withServer(wrapper, async (url) => {
                    const instance = storage.database.instanceId;
                    const original = await sourceTag(url, instance);
                    const pending = fetch(url + path, {
                        headers: { ...auth(instance), 'If-Match': original },
                    });
                    await started;
                    // Processing an independent real HTTP request before the cold
                    // response ends requires yielding the actual server event loop.
                    const health = await fetch(url + '/health');
                    expect(health.status).toBe(200);
                    await health.arrayBuffer();
                    expect(healthWhileBuilding).toBe(true);
                    expect(coldFinished).toBe(false);
                    const replacement = await fetch(
                        url + '/v1/playlists/synthetic',
                        {
                            method: 'PUT',
                            headers: {
                                ...auth(instance),
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                                ...source,
                                password: 'replacement-secret',
                            }),
                        }
                    );
                    expect(replacement.ok).toBe(true);
                    await replacement.arrayBuffer();
                    const fresh = await page(url, instance);
                    expect(fresh.total).toBe(1);
                    expect(fresh.items[0].name).toBe('Replacement');
                    const old = await pending;
                    expect([409, 412]).toContain(old.status);
                    expect(await old.text()).not.toContain('Synthetic 100000');
                    // Replacement index still available after cancelled worker exits.
                    expect((await page(url, instance)).revision).toBe(
                        fresh.revision
                    );
                });
            }),
        30000
    );
});
