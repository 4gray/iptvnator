import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { m3uDocument, withTempStorage } from './server-storage.spec-helpers';

const source = (id: string) => ({
    id,
    title: id,
    kind: 'xtream',
    serverUrl: 'https://panel.test',
    username: id,
    password: 'synthetic-secret',
});
const body = (method: string, value: unknown, headers = {}): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(value),
});

describe('source synchronization API', () => {
    it('distinguishes M3U paths with a trailing slash when assigning canonical IDs', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    clientOrigins: ['http://localhost:4200'],
                    resolveHostname: resolvePublicHost,
                    httpClient: new StubHttpClient(),
                }),
                async (base, fetch) => {
                    const create = (id: string, url: string) =>
                        fetch(
                            `${base}/v1/sources/${id}`,
                            body(
                                'PUT',
                                { id, title: id, kind: 'm3u-url', url },
                                { 'If-None-Match': '*' }
                            )
                        );
                    expect(
                        (await create('a', 'https://host.test/list')).status
                    ).toBe(201);
                    expect(
                        (await create('b', 'https://host.test/list/')).status
                    ).toBe(201);
                    const same = await create(
                        'c',
                        'https://HOST.test:443/list/'
                    );
                    expect(await same.json()).toMatchObject({ id: 'b' });
                }
            )
        ));

    it('creates, deduplicates and conditionally edits sources without overwriting user data', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    clientOrigins: ['http://localhost:4200'],
                    resolveHostname: resolvePublicHost,
                    httpClient: new StubHttpClient(),
                }),
                async (base, fetch) => {
                    const url = `${base}/v1/sources`;
                    expect(
                        (
                            await fetch(
                                `${url}/wrong-instance`,
                                body('PUT', source('wrong-instance'), {
                                    'If-None-Match': '*',
                                    'X-IPTVnator-Instance-Id': 'another-nas',
                                })
                            )
                        ).status
                    ).toBe(409);
                    expect(storage.playlists.get('wrong-instance')).toBeNull();
                    expect(
                        (await fetch(`${url}/x`, body('PUT', source('x'))))
                            .status
                    ).toBe(428);
                    const created = await fetch(
                        `${url}/x`,
                        body('PUT', source('x'), { 'If-None-Match': '*' })
                    );
                    expect(created.status).toBe(201);
                    const revision = created.headers.get('etag')!;
                    const duplicate = await fetch(
                        `${url}/other`,
                        body(
                            'PUT',
                            { ...source('x'), id: 'other' },
                            { 'If-None-Match': '*' }
                        )
                    );
                    expect(await duplicate.json()).toMatchObject({ id: 'x' });
                    storage.playlists.upsert(
                        {
                            ...storage.playlists.get('x'),
                            favorites: ['keep-me'],
                            stalkerToken: 'local-session',
                        },
                        { keepPayload: false }
                    );
                    const changed = await fetch(
                        `${url}/x`,
                        body(
                            'PATCH',
                            { ...source('x'), title: 'Shared' },
                            { 'If-Match': revision }
                        )
                    );
                    expect(changed.status).toBe(200);
                    expect(storage.playlists.get('x')).toMatchObject({
                        favorites: ['keep-me'],
                        stalkerToken: 'local-session',
                    });
                    expect(
                        (
                            await fetch(
                                `${url}/x`,
                                body('PATCH', source('x'), {
                                    'If-Match': revision,
                                })
                            )
                        ).status
                    ).toBe(412);
                    const inventory = await fetch(url);
                    const list = await inventory.json();
                    expect(list).toMatchObject({
                        entries: [expect.any(Object)],
                    });
                    expect(JSON.stringify(list)).not.toContain('keep-me');
                    expect(JSON.stringify(list)).not.toContain('local-session');
                    expect(
                        (
                            await fetch(url, {
                                headers: {
                                    'If-None-Match':
                                        inventory.headers.get('etag')!,
                                },
                            })
                        ).status
                    ).toBe(304);
                    expect(
                        (
                            await fetch(`${url}/x`, {
                                method: 'DELETE',
                                headers: {
                                    'If-Match': changed.headers.get('etag')!,
                                },
                            })
                        ).status
                    ).toBe(200);
                    expect(
                        (
                            await fetch(
                                `${url}/x`,
                                body('PATCH', source('x'), {
                                    'If-Match': revision,
                                })
                            )
                        ).status
                    ).toBe(404);
                }
            )
        ));

    it('preserves punctuation in historical source IDs', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    httpClient: new StubHttpClient(),
                    resolveHostname: resolvePublicHost,
                }),
                async (base, fetch) => {
                    for (const id of ['news..archive', 'family//news']) {
                        const segment = encodeURIComponent(id);
                        const url = `${base}/v1/sources/${segment}`;
                        const created = await fetch(
                            url,
                            body('PUT', source(id), { 'If-None-Match': '*' })
                        );
                        expect(created.status).toBe(201);
                        expect(await (await fetch(url)).json()).toMatchObject({
                            id,
                        });
                        const legacy = await fetch(
                            `${base}/v1/playlists/${segment}`
                        );
                        expect(await legacy.json()).toMatchObject({ _id: id });
                    }
                }
            )
        ));

    it('keeps uploaded M3U out of inventory and invalidates tags after legacy mutations', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    clientOrigins: ['http://localhost:4200'],
                    resolveHostname: resolvePublicHost,
                    httpClient: new StubHttpClient(),
                }),
                async (base, fetch) => {
                    const rawM3u =
                        '#EXTM3U\n#EXTINF:-1,One\nhttps://media.test/one';
                    const id = 'family/news';
                    const encodedId = encodeURIComponent(id);
                    const created = await fetch(
                        `${base}/v1/sources/${encodedId}`,
                        body(
                            'PUT',
                            {
                                id,
                                title: 'Upload',
                                kind: 'm3u-text',
                                rawM3u,
                            },
                            { 'If-None-Match': '*' }
                        )
                    );
                    expect(created.status).toBe(201);
                    const first = await fetch(`${base}/v1/sources`);
                    const legacy = await (
                        await fetch(`${base}/v1/playlists/${encodedId}`)
                    ).json();
                    expect(legacy).toMatchObject({
                        playlist: {
                            items: [
                                expect.objectContaining({
                                    name: 'One',
                                    url: 'https://media.test/one',
                                }),
                            ],
                        },
                    });
                    expect(JSON.stringify(await first.json())).not.toContain(
                        rawM3u
                    );
                    expect(
                        await (
                            await fetch(`${base}/v1/sources/${encodedId}`)
                        ).json()
                    ).toMatchObject({ id, rawM3u });
                    const { playlist, ...legacyUpload } = m3uDocument('legacy');
                    const header = {
                        raw: '#EXTM3U x-tvg-url="https://guide.test/epg.xml"',
                    };
                    const stored = await fetch(
                        `${base}/v1/playlists/legacy`,
                        body('PUT', {
                            ...legacyUpload,
                            url: undefined,
                            ...playlist,
                            header,
                        })
                    );
                    expect(stored.ok).toBe(true);
                    expect(
                        await (await fetch(`${base}/v1/sources/legacy`)).json()
                    ).toMatchObject({
                        kind: 'm3u-text',
                        rawM3u: `${header.raw}\n#EXTINF:-1,A\nhttps://example.test/a`,
                    });
                    expect(storage.playlists.get('legacy')).toMatchObject({
                        header,
                        items: playlist.items,
                    });
                    const second = await fetch(`${base}/v1/sources`, {
                        headers: {
                            'If-None-Match': first.headers.get('etag')!,
                        },
                    });
                    expect(second.status).toBe(200);
                    expect(
                        (
                            await fetch(`${base}/v1/sources`, {
                                method: 'DELETE',
                                headers: {
                                    'If-Match': first.headers.get('etag')!,
                                },
                            })
                        ).status
                    ).toBe(412);
                    expect(
                        (
                            await fetch(`${base}/v1/sources`, {
                                method: 'DELETE',
                                headers: {
                                    'If-Match': second.headers.get('etag')!,
                                },
                            })
                        ).status
                    ).toBe(200);
                }
            )
        ));

    it('rejects runtime fields and protects source endpoints with the instance token', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    accessToken: 'server-secret',
                    clientOrigins: [],
                    resolveHostname: resolvePublicHost,
                    httpClient: new StubHttpClient(),
                }),
                async (base, fetch) => {
                    expect((await fetch(`${base}/v1/sources`)).status).toBe(
                        401
                    );
                    expect(
                        (
                            await fetch(
                                `${base}/v1/sources/x`,
                                body(
                                    'PUT',
                                    { ...source('x'), favorites: [] },
                                    {
                                        Authorization: 'Bearer server-secret',
                                        'If-None-Match': '*',
                                    }
                                )
                            )
                        ).status
                    ).toBe(400);
                }
            )
        ));

    it('accepts the weak revision a gzipping proxy sends and still rejects stale ones', () =>
        withTempStorage((storage) =>
            withServer(
                createWebBackendApp({
                    storage,
                    clientOrigins: [],
                    resolveHostname: resolvePublicHost,
                    httpClient: new StubHttpClient(),
                }),
                async (base, fetch) => {
                    const url = `${base}/v1/sources`;
                    // nginx's gzip rewrites `"tag"` to `W/"tag"`.
                    const weak = (tag: string | null) => `W/${tag}`;
                    const remove = (path: string, ifMatch?: string) =>
                        fetch(path, {
                            method: 'DELETE',
                            headers: ifMatch ? { 'If-Match': ifMatch } : {},
                        });
                    const created = await fetch(
                        `${url}/weak`,
                        body('PUT', source('weak'), { 'If-None-Match': '*' })
                    );
                    expect(created.status).toBe(201);
                    const revision = created.headers.get('etag');
                    const patch = (ifMatch: string) =>
                        fetch(
                            `${url}/weak`,
                            body(
                                'PATCH',
                                { ...source('weak'), title: ifMatch },
                                { 'If-Match': ifMatch }
                            )
                        );
                    expect((await patch('W/"another"')).status).toBe(412);
                    expect((await patch('*')).status).toBe(412);
                    const changed = await patch(weak(revision));
                    expect(changed.status).toBe(200);
                    expect((await patch(weak(revision))).status).toBe(412);
                    expect((await remove(`${url}/weak`)).status).toBe(428);
                    expect((await remove(`${url}/weak`, '*')).status).toBe(412);
                    expect(
                        (
                            await remove(
                                `${url}/weak`,
                                weak(changed.headers.get('etag'))
                            )
                        ).status
                    ).toBe(200);
                    expect(storage.playlists.get('weak')).toBeNull();

                    await fetch(
                        `${url}/other`,
                        body('PUT', source('other'), { 'If-None-Match': '*' })
                    );
                    const inventory = await fetch(url);
                    const collection = inventory.headers.get('etag');
                    expect((await remove(url, '*')).status).toBe(412);
                    expect((await remove(url, '"stale", *')).status).toBe(412);
                    expect((await remove(url, 'W/"stale"')).status).toBe(412);
                    expect(storage.playlists.get('other')).not.toBeNull();
                    expect((await remove(url, weak(collection))).status).toBe(
                        200
                    );
                    expect(storage.playlists.get('other')).toBeNull();
                }
            )
        ));
});
