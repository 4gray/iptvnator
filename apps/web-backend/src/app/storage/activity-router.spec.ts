import { SqliteActivityServerStore } from '@iptvnator/shared/database/activity-sync';
import type { ServerInstanceInfo } from '@iptvnator/shared/interfaces';
import type {
    ActivitySourceContext,
    ActivityListResponse,
    ActivityApplyResult,
    ActivityResumePreviewResponse,
    ActivityResumePrefetchResponse,
    PersonalScope,
} from '@iptvnator/shared/interfaces/activity-sync';
import { createWebBackendApp } from '../web-backend-app';
import {
    resolvePublicHost,
    StubHttpClient,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage } from './server-storage.spec-helpers';
import { ServerActivityService } from './activity-service';
import type { ServerStorage } from './server-storage';

const source = {
    _id: 'source',
    title: 'Provider',
    type: 'xtream',
    serverUrl: 'https://provider.test',
    username: 'user',
    password: 'private',
    favorites: ['local-favorite'],
};
const app = (storage: ServerStorage) =>
    createWebBackendApp({
        clientOrigins: ['http://localhost:4200'],
        httpClient: new StubHttpClient(),
        resolveHostname: resolvePublicHost,
        storage,
        accessToken: 'test-token',
    });
const headers = (instanceId: string) => ({
    authorization: 'Bearer test-token',
    'content-type': 'application/json',
    'x-iptvnator-instance-id': instanceId,
});

describe('activity HTTP API', () => {
    it('keeps a busy preview store retryable without exposing its error message', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const preview = jest
                .spyOn(SqliteActivityServerStore.prototype, 'resumePreview')
                .mockImplementationOnce(() => {
                    throw Object.assign(new Error('synthetic detail'), {
                        code: 'SQLITE_BUSY',
                    });
                });
            try {
                await withServer(app(storage), async (url) => {
                    const response = await fetch(
                        `${url}/v1/activity/sources/source/resume-preview?scope=shared&limit=1`,
                        {
                            headers: {
                                ...headers(storage.database.instanceId),
                                'if-match': storage.revisions.etag('source'),
                            },
                        }
                    );
                    expect(response.status).toBe(503);
                    const body = await response.json();
                    expect(body).toMatchObject({ code: 'storage_busy' });
                    expect(JSON.stringify(body)).not.toContain(
                        'synthetic detail'
                    );
                });
            } finally {
                preview.mockRestore();
            }
        }));

    it('rejects stale previews before initializing the source context', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const context = () =>
                storage.database.sqlite
                    .prepare(
                        'SELECT incarnation FROM activity_source_context WHERE source_id = ?'
                    )
                    .get('source');
            expect(context()).toBeUndefined();
            await withServer(app(storage), async (url) => {
                const path = `${url}/v1/activity/sources/source/resume-preview?scope=shared&limit=1`;
                const auth = headers(storage.database.instanceId);
                const rejected = await fetch(path, {
                    headers: { ...auth, 'if-match': '"stale"' },
                });
                expect(rejected.status).toBe(412);
                expect(context()).toBeUndefined();
                const valid = {
                    ...auth,
                    'if-match': storage.revisions.etag('source'),
                };
                const invalid = await fetch(path + '&cursor=abc', {
                    headers: valid,
                });
                expect(invalid.status).toBe(400);
                expect((await fetch(path, { headers: valid })).status).toBe(
                    200
                );
                expect(context()).toBeDefined();
            });
        }));

    it('serves revision-fenced resume pages and honors latest resets before filtering', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const service = new ServerActivityService(storage);
            const context = service.context('source');
            const instanceId = storage.database.instanceId;
            const put = (
                id: string,
                seriesId: string,
                date: string,
                position: number,
                watched = false,
                scope: PersonalScope = 'shared'
            ) =>
                service.states.apply(
                    {
                        instanceId,
                        scope,
                        sourceId: 'source',
                        sourceIncarnation: context.sourceIncarnation,
                        content: {
                            provider: 'xtream',
                            kind: 'episode',
                            id,
                            seriesId,
                        },
                    },
                    {
                        kind: 'import',
                        operationId: 'test-' + id,
                        deviceId: 'test',
                        expectedRevision: 0,
                        watched,
                        resume: position ? { positionSeconds: position } : null,
                        positionMetadata: {
                            contentXtreamId: Number(id),
                            playedAt: date,
                        },
                    }
                );
            put('1', 'a', '2026-01-01T00:00:00.000Z', 10);
            put('2', 'a', '2026-01-02T00:00:00.000Z', 0);
            put('3', 'b', '2026-01-03T00:00:00.000Z', 20);
            put('9', 'b', '2026-01-03T00:00:00.000Z', 21);
            put('4', 'c', '2026-01-04T00:00:00.000Z', 30);
            put('5', 'd', '2026-01-05T00:00:00.000Z', 40, true);
            put('6', 'd', '2026-01-01T00:00:00.000Z', 10);
            put('10', 'e', '2026-01-09T00:00:00.000Z', 40);
            put('11', 'e', '2025-01-01T00:00:00.000Z', 0);
            storage.profiles.household.setEnabled(true);
            const profile = storage.profiles.create({
                name: 'Synthetic',
                pinHash: null,
            });
            put('8', 'c', '2026-01-07T00:00:00.000Z', 50, false, profile.scope);
            await withServer(app(storage), async (url) => {
                const endpoint = `${url}/v1/activity/sources/source/resume-preview`;
                const etag = storage.revisions.etag('source');
                const auth = { ...headers(instanceId), 'if-match': etag };
                const path = `${endpoint}?scope=shared&limit=1`;
                expect((await fetch(path)).status).toBe(401);
                expect(
                    (await fetch(path, { headers: headers(instanceId) })).status
                ).toBe(412);
                expect(
                    (await fetch(`${endpoint}?limit=1`, { headers: auth }))
                        .status
                ).toBe(400);
                expect(
                    (
                        await fetch(`${endpoint}?scope=shared&limit=33`, {
                            headers: auth,
                        })
                    ).status
                ).toBe(400);
                const first = (await (
                    await fetch(path, { headers: auth })
                ).json()) as ActivityResumePreviewResponse;
                expect(first).toMatchObject({
                    instanceId,
                    scope: 'shared',
                    sourceEtag: etag,
                    context,
                });
                expect(first.entries.map((e) => e.address.content.id)).toEqual([
                    '4',
                ]);
                const cursor = first.cursor;
                expect(cursor).toBeDefined();
                if (!cursor) throw new Error('Expected resume cursor');
                const nextPath = `${path}&cursor=${encodeURIComponent(cursor)}`;
                const second = (await (
                    await fetch(nextPath, { headers: auth })
                ).json()) as ActivityResumePreviewResponse;
                expect(second.entries.map((e) => e.address.content.id)).toEqual(
                    ['3']
                );
                expect(second.revision).toBe(first.revision);
                expect(second.cursor).toBeUndefined();
                const otherPath = `${endpoint}?scope=${encodeURIComponent(profile.scope)}&limit=1`;
                const other = (await (
                    await fetch(otherPath, { headers: auth })
                ).json()) as ActivityResumePreviewResponse;
                expect(other.entries.map((e) => e.address.content.id)).toEqual([
                    '8',
                ]);
                expect(
                    (
                        await fetch(
                            `${otherPath}&cursor=${encodeURIComponent(cursor)}`,
                            { headers: auth }
                        )
                    ).status
                ).toBe(409);
                storage.profiles.household.setEnabled(false);
                expect((await fetch(otherPath, { headers: auth })).status).toBe(
                    409
                );
                put('7', 'b', '2026-01-06T00:00:00.000Z', 0);
                expect((await fetch(nextPath, { headers: auth })).status).toBe(
                    409
                );
                storage.playlists.upsert(
                    { ...source, title: 'changed' },
                    { keepPayload: false }
                );
                storage.revisions.bump('source');
                expect((await fetch(path, { headers: auth })).status).toBe(412);
                const updatedAuth = {
                    ...auth,
                    'if-match': storage.revisions.etag('source'),
                };
                expect(
                    (await fetch(nextPath, { headers: updatedAuth })).status
                ).toBe(409);
                storage.playlists.upsert(
                    { ...source, username: 'new-account' },
                    { keepPayload: false }
                );
                storage.revisions.bump('source');
                const reincarnated = (await (
                    await fetch(path, {
                        headers: {
                            ...auth,
                            'if-match': storage.revisions.etag('source'),
                        },
                    })
                ).json()) as ActivityResumePreviewResponse;
                expect(reincarnated.context.sourceIncarnation).not.toBe(
                    context.sourceIncarnation
                );
                expect(reincarnated.entries).toEqual([]);
            });
        }));

    it('only prefetches the current unprotected adult in one read snapshot', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const service = new ServerActivityService(storage);
            const instanceId = storage.database.instanceId;
            storage.profiles.household.setEnabled(true);
            const adult = storage.profiles.create({
                name: 'Synthetic adult',
                pinHash: null,
            });
            const locked = storage.profiles.create({
                name: 'Synthetic protected',
                pinHash: 'synthetic',
            });
            const kid = storage.profiles.create({
                name: 'Synthetic child',
                pinHash: null,
                kids: true,
            });
            const context = service.context('source');
            service.states.apply(
                {
                    instanceId,
                    scope: adult.scope,
                    sourceId: 'source',
                    sourceIncarnation: context.sourceIncarnation,
                    content: { provider: 'xtream', kind: 'vod', id: '7' },
                },
                {
                    kind: 'import',
                    operationId: 'prefetch-test',
                    deviceId: 'test',
                    expectedRevision: 0,
                    watched: false,
                    resume: { positionSeconds: 27 },
                    positionMetadata: {
                        contentXtreamId: 7,
                        playedAt: '2026-01-01T00:00:00.000Z',
                    },
                }
            );
            const snapshot = storage.profiles.snapshot.bind(storage.profiles);
            const snapshotSpy = jest
                .spyOn(storage.profiles, 'snapshot')
                .mockImplementation(() => {
                    expect(storage.database.sqlite.inTransaction).toBe(true);
                    return snapshot();
                });
            const revision = () => storage.profiles.household.revision();
            const query = (
                profile: { id: string; scope: string },
                rev = revision()
            ) =>
                new URLSearchParams({
                    profileId: profile.id,
                    profilesRevision: String(rev),
                    scope: profile.scope,
                    limit: '12',
                }).toString();
            await withServer(app(storage), async (url) => {
                const endpoint =
                    url + '/v1/activity/sources/source/resume-prefetch';
                const auth = {
                    ...headers(instanceId),
                    'if-match': storage.revisions.etag('source'),
                };
                const path = endpoint + '?' + query(adult);
                expect((await fetch(path)).status).toBe(401);
                expect(
                    (
                        await fetch(path, {
                            headers: {
                                ...auth,
                                'x-iptvnator-instance-id': 'wrong',
                            },
                        })
                    ).status
                ).toBe(409);
                expect(
                    (
                        await fetch(path, {
                            headers: {
                                ...auth,
                                'if-match': 'W/' + auth['if-match'],
                            },
                        })
                    ).status
                ).toBe(412);
                expect(
                    (await fetch(path + '&cursor=next', { headers: auth }))
                        .status
                ).toBe(400);
                expect(
                    (await fetch(path + '&limit=1', { headers: auth })).status
                ).toBe(400);
                expect(
                    (
                        await fetch(path.replace('limit=12', 'limit=33'), {
                            headers: auth,
                        })
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(
                            path.replace(
                                'profilesRevision=' + revision(),
                                'profilesRevision=9007199254740992'
                            ),
                            { headers: auth }
                        )
                    ).status
                ).toBe(400);
                const reply = await fetch(path, { headers: auth });
                expect(reply.status).toBe(200);
                expect(reply.headers.get('cache-control')).toBe('no-store');
                const body =
                    (await reply.json()) as ActivityResumePrefetchResponse;
                expect(body).toMatchObject({
                    profileId: adult.id,
                    profilesRevision: revision(),
                    scope: adult.scope,
                    context,
                    instanceId,
                    sourceEtag: auth['if-match'],
                });
                expect(
                    body.entries.map((entry) => entry.address.content.id)
                ).toEqual(['7']);
                expect(snapshotSpy).toHaveBeenCalled();
                for (const profile of [
                    locked,
                    kid,
                    { id: adult.id, scope: locked.scope },
                ]) {
                    const denied = await fetch(
                        endpoint + '?' + query(profile),
                        { headers: auth }
                    );
                    expect(denied.status).toBe(409);
                    expect(await denied.json()).not.toHaveProperty('entries');
                }
                const oldRevision = revision();
                storage.profiles.update(adult.id, { pinHash: 'synthetic' });
                expect(
                    (
                        await fetch(
                            endpoint + '?' + query(adult, oldRevision),
                            { headers: auth }
                        )
                    ).status
                ).toBe(409);
                expect(
                    (
                        await fetch(endpoint + '?' + query(adult), {
                            headers: auth,
                        })
                    ).status
                ).toBe(409);
                storage.profiles.update(adult.id, { pinHash: null });
                storage.profiles.household.setEnabled(false);
                expect(
                    (
                        await fetch(endpoint + '?' + query(adult), {
                            headers: auth,
                        })
                    ).status
                ).toBe(409);
                storage.profiles.household.setEnabled(true);
                storage.profiles.delete(adult.id);
                expect(
                    (
                        await fetch(endpoint + '?' + query(adult), {
                            headers: auth,
                        })
                    ).status
                ).toBe(409);
                // Default is likewise subject to current household/profile policy.
                const defaultProfile = { id: 'default', scope: 'shared' };
                expect(
                    (
                        await fetch(endpoint + '?' + query(defaultProfile), {
                            headers: auth,
                        })
                    ).status
                ).toBe(200);
                storage.profiles.update('default', { pinHash: 'synthetic' });
                expect(
                    (
                        await fetch(endpoint + '?' + query(defaultProfile), {
                            headers: auth,
                        })
                    ).status
                ).toBe(409);
                // Speculative requests do not initialize missing source contexts.
                storage.profiles.update('default', { pinHash: null });
                storage.database.sqlite
                    .prepare(
                        'DELETE FROM activity_source_context WHERE source_id = ?'
                    )
                    .run('source');
                expect(
                    (
                        await fetch(endpoint + '?' + query(defaultProfile), {
                            headers: auth,
                        })
                    ).status
                ).toBe(409);
                expect(
                    storage.database.sqlite
                        .prepare(
                            'SELECT 1 FROM activity_source_context WHERE source_id = ?'
                        )
                        .get('source')
                ).toBeUndefined();
                const instance = (await (
                    await fetch(url + '/v1/instance')
                ).json()) as ServerInstanceInfo;
                expect(instance.capabilities).toContain(
                    'activity-resume-prefetch-v1'
                );
            });
            snapshotSpy.mockRestore();
        }));

    it('does not offer or mount speculative prefetch on a listener with no access protection', () =>
        withTempStorage(async (storage) => {
            const openApp = createWebBackendApp({
                clientOrigins: ['http://localhost:4200'],
                httpClient: new StubHttpClient(),
                resolveHostname: resolvePublicHost,
                storage,
                accessToken: null,
            });
            await withServer(openApp, async (url) => {
                const instance = (await (
                    await fetch(url + '/v1/instance')
                ).json()) as ServerInstanceInfo;
                expect(instance.capabilities).not.toContain(
                    'activity-resume-prefetch-v1'
                );
                const response = await fetch(
                    url +
                        '/v1/activity/sources/source/resume-prefetch?profileId=default&profilesRevision=0&scope=shared&limit=12',
                    { headers: headers(storage.database.instanceId) }
                );
                expect(response.status).toBe(404);
            });
        }));

    it('requires authentication and a verified instance without importing legacy activity', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(app(storage), async (url) => {
                expect(
                    (await fetch(`${url}/v1/activity/sources/source`)).status
                ).toBe(401);
                expect(
                    (
                        await fetch(`${url}/v1/activity/sources/source`, {
                            headers: headers('wrong'),
                        })
                    ).status
                ).toBe(409);
                const instance = (await (
                    await fetch(`${url}/v1/instance`)
                ).json()) as ServerInstanceInfo;
                expect(instance.capabilities).toContain('activity-v1');
                expect(instance.capabilities).toContain(
                    'activity-resume-preview-v1'
                );
                const list = (await (
                    await fetch(`${url}/v1/activity/sources/source/items`, {
                        headers: headers(storage.database.instanceId),
                    })
                ).json()) as ActivityListResponse;
                expect(list.entries).toEqual([]);
                expect(storage.playlists.get('source')?.['favorites']).toEqual([
                    'local-favorite',
                ]);
            });
        }));

    it('persists checkpoints, retry receipts and reset barriers through the real HTTP path', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            await withServer(app(storage), async (url) => {
                const id = storage.database.instanceId;
                const context = (await (
                    await fetch(`${url}/v1/activity/sources/source`, {
                        headers: headers(id),
                    })
                ).json()) as ActivitySourceContext;
                const address = {
                    instanceId: id,
                    scope: 'shared',
                    sourceId: 'source',
                    sourceIncarnation: context.sourceIncarnation,
                    content: { provider: 'xtream', kind: 'vod', id: '42' },
                };
                const send = async (operation: unknown) => {
                    const response = await fetch(
                        `${url}/v1/activity/operations`,
                        {
                            method: 'POST',
                            headers: headers(id),
                            body: JSON.stringify({ address, operation }),
                        }
                    );
                    return {
                        status: response.status,
                        body: (await response.json()) as ActivityApplyResult,
                    };
                };
                const begin = {
                    kind: 'begin',
                    operationId: 'begin',
                    deviceId: 'desktop',
                    expectedRevision: 0,
                    sessionId: 'playing',
                };
                const first = await send(begin);
                expect(first.body.state.generation).toBe(1);
                const tick = {
                    kind: 'checkpoint',
                    operationId: 'tick',
                    deviceId: 'desktop',
                    sessionId: 'playing',
                    generation: 1,
                    sequence: 1,
                    resume: { positionSeconds: 95, durationSeconds: 100 },
                    positionMetadata: {
                        contentXtreamId: 42,
                        title: 'Synthetic movie',
                        playedAt: '2026-09-02T09:00:00.000Z',
                    },
                };
                const saved = await send(tick);
                expect(saved.body.state.watched).toBe(true);
                expect(
                    await send({
                        ...tick,
                        positionMetadata: {
                            ...tick.positionMetadata,
                            playedAt: '2026-09-02T10:00:00+01:00',
                        },
                    })
                ).toEqual(saved);
                expect(
                    (
                        await send({
                            ...tick,
                            positionMetadata: {
                                ...tick.positionMetadata,
                                playedAt: '2026-09-02T09:00:01.000Z',
                            },
                        })
                    ).status
                ).toBe(409);
                const legacyTick = {
                    ...tick,
                    operationId: 'legacy-tick',
                    sequence: 2,
                    positionMetadata: {
                        contentXtreamId: 42,
                        title: 'Synthetic movie',
                    },
                };
                const legacyReceipt = await send(legacyTick);
                expect(legacyReceipt.body.status).toBe('applied');
                expect(
                    await send({
                        ...legacyTick,
                        positionMetadata: tick.positionMetadata,
                    })
                ).toEqual(legacyReceipt);
                expect(await send(begin)).toEqual(first);
                expect(
                    (
                        await send({
                            kind: 'reset',
                            operationId: 'reset',
                            deviceId: 'phone',
                            expectedRevision: 3,
                        })
                    ).body.state.resume
                ).toBeNull();
                expect(
                    (await send({ ...tick, operationId: 'late', sequence: 2 }))
                        .body.status
                ).toBe('conflict');
                const entries = (await (
                    await fetch(`${url}/v1/activity/sources/source/items`, {
                        headers: headers(id),
                    })
                ).json()) as ActivityListResponse;
                expect(entries.entries[0].state).toMatchObject({
                    revision: 4,
                    watched: false,
                    resume: null,
                });
                expect(
                    (await send({ ...begin, sessionId: 'changed' })).status
                ).toBe(409);
                expect(
                    (
                        await send({
                            ...tick,
                            operationId: 'bad',
                            resume: { positionSeconds: -1 },
                        })
                    ).status
                ).toBe(400);
            });
        }));

    it('retains activity through canonical URL, password and metadata-only edits', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const service = new ServerActivityService(storage);
            const old = service.context('source');
            storage.playlists.upsert(
                {
                    ...source,
                    serverUrl: 'HTTPS://PROVIDER.TEST/',
                    password: 'synthetic-rotated-secret',
                    title: 'Synthetic renamed source',
                },
                { keepPayload: false }
            );
            expect(service.context('source').sourceIncarnation).toBe(
                old.sourceIncarnation
            );
        }));

    it.each(['account', 'endpoint', 'mac'] as const)(
        'retires an unobserved %s round-trip inside the source update transaction',
        (change) =>
            withTempStorage(async (storage) => {
                const original =
                    change === 'mac'
                        ? {
                              ...source,
                              type: 'stalker',
                              serverUrl: undefined,
                              portalUrl: 'https://synthetic.invalid',
                              macAddress: '00:11:22:33:44:55',
                          }
                        : source;
                storage.playlists.upsert(original, { keepPayload: false });
                const service = new ServerActivityService(storage);
                const old = service.context('source');
                const changed =
                    change === 'account'
                        ? { ...original, username: 'synthetic-other-account' }
                        : change === 'endpoint'
                          ? {
                                ...original,
                                serverUrl: 'https://synthetic-other.invalid',
                            }
                          : { ...original, macAddress: '00:11:22:33:44:66' };
                expect(() =>
                    storage.database.transaction(() => {
                        storage.playlists.upsert(changed, {
                            keepPayload: false,
                        });
                        throw new Error('Synthetic rollback');
                    })
                ).toThrow('Synthetic rollback');
                expect(service.context('source').sourceIncarnation).toBe(
                    old.sourceIncarnation
                );
                storage.playlists.upsert(changed, { keepPayload: false });
                storage.playlists.upsert(original, { keepPayload: false });
                expect(service.context('source').sourceIncarnation).not.toBe(
                    old.sourceIncarnation
                );
                expect(() =>
                    service.states.apply(
                        {
                            instanceId: storage.database.instanceId,
                            scope: 'shared',
                            sourceId: 'source',
                            sourceIncarnation: old.sourceIncarnation,
                            content: {
                                provider:
                                    change === 'mac' ? 'stalker' : 'xtream',
                                kind: 'vod',
                                id: '42',
                            },
                        },
                        {
                            kind: 'reset',
                            operationId: 'synthetic-stale-reset',
                            deviceId: 'synthetic-device',
                            expectedRevision: 0,
                        }
                    )
                ).toThrow('Source identity changed');
            })
    );

    it('rejects queued activity after source deletion/recreation and retains history separately', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const service = new ServerActivityService(storage);
            const old = service.context('source');
            storage.playlists.upsert(
                { ...source, password: 'new-secret' },
                { keepPayload: false }
            );
            expect(service.context('source').sourceIncarnation).toBe(
                old.sourceIncarnation
            );
            storage.playlists.delete('source');
            storage.playlists.upsert(source, { keepPayload: false });
            expect(service.context('source').sourceIncarnation).not.toBe(
                old.sourceIncarnation
            );
            expect(() =>
                service.states.apply(
                    {
                        instanceId: storage.database.instanceId,
                        scope: 'shared',
                        sourceId: 'source',
                        sourceIncarnation: old.sourceIncarnation,
                        content: { provider: 'xtream', kind: 'vod', id: '42' },
                    },
                    {
                        kind: 'reset',
                        operationId: 'old-reset',
                        deviceId: 'desktop',
                        expectedRevision: 0,
                    }
                )
            ).toThrow('Source identity changed');
        }));
});
