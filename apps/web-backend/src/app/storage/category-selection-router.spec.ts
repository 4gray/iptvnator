import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import {
    CATEGORY_SELECTION_CAPABILITY,
    parseCategorySelectionSnapshot,
    isCategoryEnabled,
} from '@iptvnator/shared/interfaces/category-selection';
import { createWebBackendApp } from '../web-backend-app';
import { withServer } from '../web-backend-app.spec-helpers';
import { withTempStorage, m3uDocument } from './server-storage.spec-helpers';
import { openServerStorage, type ServerStorage } from './server-storage';

const source = {
    _id: 'synthetic',
    title: 'Synthetic source',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic-user',
    password: 'synthetic-secret',
    count: 0,
    importDate: '',
    lastUsage: '',
    autoRefresh: false,
};
const token = 'synthetic-token';
const app = (storage: ServerStorage, accessToken: string | null = token) =>
    createWebBackendApp({ storage, accessToken });
const auth = (instance: string) => ({
    Authorization: `Bearer ${token}`,
    'x-iptvnator-instance-id': instance,
});
function path(scope = 'shared', section = 'movie', id = 'synthetic') {
    return `/v1/playlists/${id}/category-selection?section=${section}&scope=${encodeURIComponent(scope)}`;
}
async function read(
    url: string,
    instance: string,
    scope = 'shared',
    section = 'movie',
    id = 'synthetic'
) {
    const response = await fetch(url + path(scope, section, id), {
        headers: auth(instance),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const snapshot = parseCategorySelectionSnapshot(await response.json());
    expect(response.headers.get('etag')).toBe(snapshot.etag);
    expect(JSON.stringify(snapshot)).not.toContain('synthetic-secret');
    return snapshot;
}
function edit(
    url: string,
    snapshot: CategorySelectionSnapshot,
    patch: unknown,
    etag?: string
) {
    const a = snapshot.address;
    return fetch(url + path(a.scope, a.section, a.sourceId), {
        method: 'PATCH',
        headers: {
            ...auth(a.instanceId),
            'Content-Type': 'application/json',
            ...(etag ? { 'If-Match': etag } : {}),
        },
        body: JSON.stringify(patch),
    });
}
async function save(
    url: string,
    snapshot: CategorySelectionSnapshot,
    changes: { categoryId: string; enabled: boolean | null }[],
    defaultEnabled?: boolean
) {
    const response = await edit(
        url,
        snapshot,
        {
            sourceIncarnation: snapshot.address.sourceIncarnation,
            changes,
            ...(defaultEnabled === undefined ? {} : { defaultEnabled }),
        },
        snapshot.etag
    );
    expect(response.status).toBe(200);
    const next = parseCategorySelectionSnapshot(
        await response.json(),
        snapshot.address
    );
    expect(response.headers.get('etag')).toBe(next.etag);
    return next;
}

describe('authenticated source category selection HTTP resource', () => {
    it('advertises only on guarded storage; requires valid instance, explicit scope and provider section', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.playlists.upsert(m3uDocument('m3u'), {
                keepPayload: false,
            });
            const instance = storage.database.instanceId;
            await withServer(app(storage, null), async (url) => {
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities
                ).not.toContain(CATEGORY_SELECTION_CAPABILITY);
                expect((await fetch(url + path())).status).toBe(404);
                expect(
                    storage.database.sqlite
                        .prepare(
                            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'category_selection_preferences'"
                        )
                        .get()
                ).toBeUndefined();
                const profile = storage.profiles.create({
                    name: 'Synthetic viewer',
                    pinHash: null,
                });
                expect(storage.profiles.delete(profile.id)).toBe(true);
            });
            await withServer(app(storage), async (url) => {
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities
                ).toContain(CATEGORY_SELECTION_CAPABILITY);
                expect((await fetch(url + path())).status).toBe(401);
                expect(
                    (await fetch(url + path(), { headers: auth('wrong') }))
                        .status
                ).toBe(409);
                expect(
                    (
                        await fetch(
                            url +
                                '/v1/playlists/synthetic/category-selection?section=movie',
                            { headers: auth(instance) }
                        )
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(url + path() + '&scope=shared', {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(url + path('shared', 'radio'), {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(url + path('shared', 'movie', 'm3u'), {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(400);
                expect(
                    (
                        await fetch(
                            url + path('shared', 'movie', 'not-found'),
                            { headers: auth(instance) }
                        )
                    ).status
                ).toBe(404);
                for (const invalidPath of [
                    path('shared', 'unknown'),
                    path() + '&section=series',
                    path() + '&extra=value',
                ]) {
                    const result = await fetch(url + invalidPath, {
                        headers: auth(instance),
                    });
                    expect(result.status).toBe(400);
                }
                const initial = await read(url, instance);
                expect(initial).toMatchObject({
                    version: 1,
                    address: {
                        instanceId: instance,
                        sourceId: 'synthetic',
                        provider: 'xtream',
                        section: 'movie',
                        scope: 'shared',
                    },
                    baseline: {
                        revision: 0,
                        defaultEnabled: true,
                        choices: [],
                    },
                    overrides: null,
                });
                const explicit = await save(url, initial, [], true);
                expect(explicit.baseline.revision).toBe(1);
                expect(explicit.etag).not.toBe(initial.etag);
                expect((await save(url, explicit, [], true)).etag).toBe(
                    explicit.etag
                );
                const m3u = await read(url, instance, 'shared', 'live', 'm3u');
                expect(m3u.address.provider).toBe('m3u');
                const group = await save(
                    url,
                    m3u,
                    [
                        { categoryId: '*', enabled: false },
                        { categoryId: ' Synthetic Group ', enabled: true },
                    ],
                    false
                );
                expect(isCategoryEnabled(group, '*')).toBe(false);
                expect(isCategoryEnabled(group, ' Synthetic Group ')).toBe(
                    true
                );
                expect(isCategoryEnabled(group, 'Synthetic Group')).toBe(false);
            });
        }));

    it('persists exact M3U groups including the ungrouped key across profile inheritance and database reopen', () =>
        withTempStorage(async (storage) => {
            const id = 'm3u';
            storage.playlists.upsert(m3uDocument(id), { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const viewer = storage.profiles.create({
                name: 'Synthetic viewer',
                pinHash: null,
            }).scope;
            const instance = storage.database.instanceId;
            let original: CategorySelectionSnapshot;
            await withServer(app(storage), async (url) => {
                const initial = await read(url, instance, 'shared', 'live', id);
                original = await save(url, initial, [
                    { categoryId: '', enabled: false },
                    { categoryId: ' ', enabled: true },
                    { categoryId: '  ', enabled: false },
                    { categoryId: 'EN', enabled: false },
                    { categoryId: 'en', enabled: true },
                    { categoryId: '*', enabled: true },
                ]);
                expect(isCategoryEnabled(original, '')).toBe(false);
                expect(isCategoryEnabled(original, ' ')).toBe(true);
                expect(isCategoryEnabled(original, '  ')).toBe(false);
                expect(isCategoryEnabled(original, 'EN')).toBe(false);
                expect(isCategoryEnabled(original, 'en')).toBe(true);
                expect(isCategoryEnabled(original, '*')).toBe(true);
                const inherited = await read(url, instance, viewer, 'live', id);
                expect(isCategoryEnabled(inherited, '')).toBe(false);
                const overridden = await save(url, inherited, [
                    { categoryId: '', enabled: true },
                    { categoryId: 'en', enabled: false },
                ]);
                expect(isCategoryEnabled(overridden, '')).toBe(true);
                expect(isCategoryEnabled(overridden, 'EN')).toBe(false);
                expect(isCategoryEnabled(overridden, 'en')).toBe(false);
                expect(await read(url, instance, 'shared', 'live', id)).toEqual(
                    original
                );
            });
            storage.database.close();
            const reopened = await openServerStorage();
            try {
                await withServer(app(reopened), async (url) => {
                    expect(
                        await read(url, instance, 'shared', 'live', id)
                    ).toEqual(original);
                    const overridden = await read(
                        url,
                        instance,
                        viewer,
                        'live',
                        id
                    );
                    expect(isCategoryEnabled(overridden, '')).toBe(true);
                    const inherited = await save(url, overridden, [
                        { categoryId: '', enabled: null },
                    ]);
                    expect(isCategoryEnabled(inherited, '')).toBe(false);
                    expect(isCategoryEnabled(inherited, 'en')).toBe(false);
                    expect(reopened.playlists.get(id)).toBeTruthy();
                });
            } finally {
                reopened.database.close();
            }
        }));
    it('keeps shared/default and sparse named preferences separate, fences stale writers, inherits and resets precisely', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const first = storage.profiles.create({
                name: 'Synthetic viewer one',
                pinHash: null,
            }).scope;
            const second = storage.profiles.create({
                name: 'Synthetic viewer two',
                pinHash: null,
            }).scope;
            const instance = storage.database.instanceId;
            await withServer(app(storage), async (url) => {
                const initial = await read(url, instance);
                const viewerInitial = await read(url, instance, first);
                expect(viewerInitial.overrides).toEqual({
                    revision: 0,
                    choices: [],
                });
                const body = {
                    sourceIncarnation: initial.address.sourceIncarnation,
                    changes: [{ categoryId: 'EN', enabled: true }],
                    defaultEnabled: false,
                };
                expect((await edit(url, initial, body)).status).toBe(428);
                for (const etag of [
                    '*',
                    `W/${initial.etag}`,
                    `${initial.etag}, ${initial.etag}`,
                ])
                    expect((await edit(url, initial, body, etag)).status).toBe(
                        412
                    );
                for (const changes of [
                    [{ categoryId: '*', enabled: true }],
                    [
                        { categoryId: 'EN', enabled: true },
                        { categoryId: 'EN', enabled: false },
                    ],
                    [{ categoryId: '', enabled: true }],
                    [{ categoryId: 'EN', enabled: 'yes' }],
                ])
                    expect(
                        (
                            await edit(
                                url,
                                initial,
                                { ...body, changes },
                                initial.etag
                            )
                        ).status
                    ).toBe(400);
                const baseline = await save(
                    url,
                    initial,
                    [
                        { categoryId: 'EN', enabled: true },
                        { categoryId: 'fr', enabled: false },
                    ],
                    false
                );
                expect(isCategoryEnabled(baseline, 'EN')).toBe(true);
                expect(isCategoryEnabled(baseline, 'en')).toBe(false);
                expect(isCategoryEnabled(baseline, undefined)).toBe(false);
                expect(
                    (
                        await edit(
                            url,
                            viewerInitial,
                            {
                                sourceIncarnation:
                                    viewerInitial.address.sourceIncarnation,
                                changes: [{ categoryId: 'fr', enabled: true }],
                            },
                            viewerInitial.etag
                        )
                    ).status
                ).toBe(412);
                const viewer = await read(url, instance, first);
                expect(
                    (
                        await edit(
                            url,
                            viewer,
                            {
                                sourceIncarnation:
                                    viewer.address.sourceIncarnation,
                                changes: [],
                                defaultEnabled: true,
                            },
                            viewer.etag
                        )
                    ).status
                ).toBe(400);
                const enabled = await save(url, viewer, [
                    { categoryId: 'fr', enabled: true },
                    { categoryId: 'EN', enabled: true },
                ]);
                expect(isCategoryEnabled(enabled, 'fr')).toBe(true);
                expect(
                    isCategoryEnabled(await read(url, instance, second), 'fr')
                ).toBe(false);
                expect((await read(url, instance)).etag).toBe(baseline.etag);
                const changed = await save(url, baseline, [
                    { categoryId: 'EN', enabled: false },
                ]);
                const inherited = await read(url, instance, first);
                expect(isCategoryEnabled(inherited, 'EN')).toBe(true);
                expect(
                    isCategoryEnabled(await read(url, instance, second), 'EN')
                ).toBe(false);
                expect(inherited.etag).not.toBe(enabled.etag);
                const reset = await save(url, inherited, [
                    { categoryId: 'EN', enabled: null },
                    { categoryId: 'fr', enabled: null },
                ]);
                expect(reset.overrides?.choices).toEqual([]);
                expect(isCategoryEnabled(reset, 'EN')).toBe(false);
                expect(isCategoryEnabled(reset, 'fr')).toBe(false);
                const reverted = await save(url, changed, [
                    { categoryId: 'EN', enabled: true },
                ]);
                expect(reverted.baseline.choices).toEqual(
                    baseline.baseline.choices
                );
                expect(reverted.etag).not.toBe(baseline.etag);
                expect(
                    (await read(url, instance, 'shared', 'series')).baseline
                        .revision
                ).toBe(0);
            });
        }));

    it('keeps the previous revision when two valid edits exceed the stored byte limit together', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const instance = storage.database.instanceId;
            // Each batch fits in one request. Their combined JSON exceeds 1 MiB.
            const batch = (prefix: string) =>
                Array.from({ length: 1100 }, (_, i) => ({
                    categoryId: prefix.repeat(500) + i,
                    enabled: false,
                }));
            await withServer(app(storage), async (url) => {
                const initial = await read(url, instance);
                const saved = await save(url, initial, batch('a'));
                const overflow = await edit(
                    url,
                    saved,
                    {
                        sourceIncarnation: saved.address.sourceIncarnation,
                        changes: batch('b'),
                    },
                    saved.etag
                );
                expect(overflow.status).toBe(400);
                const retained = await read(url, instance);
                expect(retained.etag).toBe(saved.etag);
                expect(retained.baseline.choices).toEqual(
                    saved.baseline.choices
                );
            });
        }));

    it('fences disabled and deleted scopes, source reincarnation, and persists choices across server reopen', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const profile = storage.profiles.create({
                name: 'Synthetic viewer',
                pinHash: null,
            });
            const instance = storage.database.instanceId;
            let saved: CategorySelectionSnapshot | undefined;
            await withServer(app(storage), async (url) => {
                const initial = await read(url, instance);
                saved = await save(url, initial, [
                    { categoryId: 'Hidden', enabled: false },
                ]);
                const viewer = await save(
                    url,
                    await read(url, instance, profile.scope),
                    [{ categoryId: 'Hidden', enabled: true }]
                );
                storage.profiles.household.setEnabled(false);
                expect(
                    (
                        await fetch(url + path(profile.scope), {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(409);
                storage.profiles.household.setEnabled(true);
                expect(
                    (
                        await edit(
                            url,
                            viewer,
                            {
                                sourceIncarnation:
                                    viewer.address.sourceIncarnation,
                                changes: [
                                    { categoryId: 'Other', enabled: false },
                                ],
                            },
                            viewer.etag
                        )
                    ).status
                ).toBe(412);
                expect(storage.profiles.delete(profile.id)).toBe(true);
                expect(
                    storage.database.sqlite
                        .prepare(
                            'SELECT scope FROM category_selection_preferences'
                        )
                        .all()
                ).toEqual([{ scope: 'shared' }]);
                expect(
                    (
                        await fetch(url + path(profile.scope), {
                            headers: auth(instance),
                        })
                    ).status
                ).toBe(409);
                expect(storage.playlists.get(source._id)).toBeTruthy();
                storage.playlists.upsert(
                    { ...source, title: 'Synthetic renamed' },
                    { keepPayload: false }
                );
                expect((await read(url, instance)).etag).toBe(saved.etag);
            });
            storage.database.close();
            const reopened = await openServerStorage();
            expect(reopened.database.instanceId).toBe(instance);
            try {
                await withServer(app(reopened), async (url) => {
                    const previous = await read(url, instance);
                    expect(previous).toEqual(saved);
                    reopened.playlists.upsert(
                        { ...source, username: 'replacement-user' },
                        { keepPayload: false }
                    );
                    const replacement = await read(url, instance);
                    expect(replacement.address.sourceIncarnation).not.toBe(
                        previous.address.sourceIncarnation
                    );
                    expect(replacement.baseline.revision).toBe(0);
                    expect(
                        (
                            await edit(
                                url,
                                previous,
                                {
                                    sourceIncarnation:
                                        previous.address.sourceIncarnation,
                                    changes: [
                                        {
                                            categoryId: 'Hidden',
                                            enabled: false,
                                        },
                                    ],
                                },
                                previous.etag
                            )
                        ).status
                    ).toBe(409);
                    reopened.playlists.upsert(source, { keepPayload: false });
                    const restored = await read(url, instance);
                    expect(restored.address.sourceIncarnation).not.toBe(
                        previous.address.sourceIncarnation
                    );
                    expect(restored.baseline.revision).toBe(0);
                    await save(url, restored, [], false);
                    reopened.playlists.upsert(m3uDocument('keep'), {
                        keepPayload: false,
                    });
                    const other = await save(
                        url,
                        await read(url, instance, 'shared', 'live', 'keep'),
                        [],
                        false
                    );
                    reopened.playlists.delete(source._id);
                    expect(
                        reopened.database.sqlite
                            .prepare(
                                'SELECT source_id FROM category_selection_preferences'
                            )
                            .all()
                    ).toEqual([{ source_id: 'keep' }]);
                    expect(
                        await read(url, instance, 'shared', 'live', 'keep')
                    ).toEqual(other);
                    reopened.playlists.upsert(source, { keepPayload: false });
                    const recreated = await read(url, instance);
                    expect(recreated.address.sourceIncarnation).not.toBe(
                        restored.address.sourceIncarnation
                    );
                    expect(recreated.baseline.revision).toBe(0);
                });
            } finally {
                reopened.database.close();
            }
        }));
});
