import { createWebBackendApp } from '../web-backend-app';
import {
    StubHttpClient,
    resolvePublicHost,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage } from './server-storage.spec-helpers';
import {
    parseCategorySelectionSnapshot,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';

const source = {
    _id: 'synthetic',
    title: 'Synthetic',
    serverUrl: 'https://provider.invalid',
    username: 'fixture-user',
    password: 'fixture-secret',
    count: 0,
};
const categories = [
    { category_id: '007', category_name: 'French' },
    { category_id: '8', category_name: 'Other' },
];

const streams = [
    { stream_id: 100, name: 'Synthetic French', category_id: '007' },
    { stream_id: 200, name: 'Synthetic other', category_id: '8' },
];
const profileChoices = [
    { categoryId: '007', enabled: false },
    { categoryId: '8', enabled: true },
];

// The desktop SQLite contract uses this inventory and checks these exact snapshots.
describe('TV catalogue with imported desktop category choices', () => {
    jest.setTimeout(30000);
    it('serves shared, inherited and profile-specific results and refuses stale revisions', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const viewer = storage.profiles.create({
                name: 'Synthetic viewer',
                pinHash: null,
            }).scope;
            const transport = new StubHttpClient();

            transport.queueResponse(streams);
            transport.queueResponse(categories);
            await withServer(
                createWebBackendApp({
                    storage,
                    httpClient: transport,
                    resolveHostname: resolvePublicHost,
                    accessToken: 'fixture-token',
                }),
                async (url) => {
                    const id = storage.database.instanceId,
                        headers = {
                            Authorization: 'Bearer fixture-token',
                            'X-IPTVnator-Instance-Id': id,
                        };
                    const route = (scope: string) =>
                        url +
                        '/v1/playlists/synthetic/category-selection?section=movie&scope=' +
                        encodeURIComponent(scope);

                    const read = async (scope: string) => {
                        const response = await fetch(route(scope), { headers });
                        expect(response.status).toBe(200);
                        const snapshot = parseCategorySelectionSnapshot(
                            await response.json()
                        );
                        expect(snapshot.address).toMatchObject({
                            instanceId: id,
                            sourceId: source._id,
                            provider: 'xtream',
                            section: 'movie',
                            scope,
                        });
                        return snapshot;
                    };
                    const edit = async (
                        snapshot: CategorySelectionSnapshot,
                        changes: { categoryId: string; enabled: boolean }[],
                        defaultEnabled?: boolean
                    ) => {
                        const res = await fetch(route(snapshot.address.scope), {
                            method: 'PATCH',
                            headers: {
                                ...headers,
                                'If-Match': snapshot.etag,
                                'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                                sourceIncarnation:
                                    snapshot.address.sourceIncarnation,
                                changes,
                                ...(defaultEnabled === undefined
                                    ? {}
                                    : { defaultEnabled }),
                            }),
                        });
                        expect(res.status).toBe(200);
                        return parseCategorySelectionSnapshot(
                            await res.json(),
                            snapshot.address
                        );
                    };

                    const initial = await read('shared');
                    expect(initial.baseline.revision).toBe(0);
                    const shared = await edit(
                        initial,
                        [{ categoryId: '8', enabled: false }],
                        true
                    );
                    expect(shared.baseline).toEqual({
                        revision: 1,
                        defaultEnabled: true,
                        choices: [{ categoryId: '8', enabled: false }],
                    });
                    expect(shared.overrides).toBeNull();
                    const inherited = await read(viewer);
                    expect(inherited.baseline).toEqual(shared.baseline);
                    expect(inherited.overrides).toEqual({
                        revision: 0,
                        choices: [],
                    });
                    const compare = async (
                        snapshot: CategorySelectionSnapshot,
                        title: string,
                        category: string
                    ) => {
                        const params = new URLSearchParams({
                            kind: 'movie',
                            limit: '40',
                            q: 'synthetic',
                            scope: snapshot.address.scope,
                            categorySelectionEtag: snapshot.etag,
                        });
                        const tv = await fetch(
                            url + '/v1/playlists/synthetic/catalog?' + params,
                            {
                                headers: {
                                    ...headers,
                                    'If-Match':
                                        storage.revisions.etag('synthetic'),
                                },
                            }
                        );
                        expect(tv.status).toBe(200);
                        const page = await tv.json();
                        expect(
                            page.items.map((x: { name: string }) => x.name)
                        ).toEqual([title]);
                        expect(
                            page.categories.map((x: { id: string }) => x.id)
                        ).toEqual([category]);
                    };
                    await compare(shared, 'Synthetic French', '007');
                    await compare(inherited, 'Synthetic French', '007');

                    const override = await edit(inherited, profileChoices);
                    expect(override.baseline).toEqual(shared.baseline);
                    expect(override.overrides).toEqual({
                        revision: 1,
                        choices: profileChoices,
                    });
                    await compare(override, 'Synthetic other', '8');
                    // A fresh read observes the TV edit. The prior revision
                    // can no longer overwrite the viewer's choices.
                    expect(await read(viewer)).toEqual(override);
                    const stale = await fetch(route(viewer), {
                        method: 'PATCH',
                        headers: {
                            ...headers,
                            'If-Match': inherited.etag,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            sourceIncarnation:
                                inherited.address.sourceIncarnation,
                            changes: [{ categoryId: '8', enabled: false }],
                        }),
                    });
                    expect(stale.status).toBe(412);
                    await compare(await read(viewer), 'Synthetic other', '8');
                    await compare(
                        await read('shared'),
                        'Synthetic French',
                        '007'
                    );

                    expect(await read('shared')).toEqual(shared);
                    expect(transport.requests).toHaveLength(2);
                }
            );
        }));
});
