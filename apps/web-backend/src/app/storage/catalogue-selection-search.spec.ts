import {
    parseCategorySelectionSnapshot,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import {
    CATEGORY_SELECTION_CATALOGUE_CAPABILITY,
    type XtreamCataloguePage,
} from '@iptvnator/shared/interfaces';
import { createWebBackendApp } from '../web-backend-app';
import {
    withServer,
    StubHttpClient,
    resolvePublicHost,
} from '../web-backend-app.spec-helpers';
import type {
    WebBackendHttpClient,
    WebBackendHttpResponse,
    ProviderTransportOptions,
} from '../validated-http-client';
import { withTempStorage } from './server-storage.spec-helpers';
import type { ServerStorage } from './server-storage';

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
const auth = (instance: string) => ({
    Authorization: 'Bearer synthetic-token',
    'x-iptvnator-instance-id': instance,
});
const list = Array.from({ length: 85 }, (_, i) => ({
    stream_id: i + 1,
    name: 'Synthetic title ' + (i + 1),
    category_id: i < 50 ? '1' : '2',
    stream_icon: 'https://art.invalid/poster.png',
}));
const categories = [
    { category_id: '1', category_name: 'Synthetic category A' },
    { category_id: '2', category_name: 'Synthetic category B' },
];
const app = (storage: ServerStorage, httpClient: WebBackendHttpClient) =>
    createWebBackendApp({
        storage,
        httpClient,
        resolveHostname: resolvePublicHost,
        accessToken: 'synthetic-token',
    });
const artworkQuery = 'ids=' + encodeURIComponent(JSON.stringify(['51']));
const preferencePath = (scope: string) =>
    '/v1/playlists/synthetic/category-selection?section=movie&scope=' +
    encodeURIComponent(scope);
async function preferences(url: string, instance: string, scope = 'shared') {
    const response = await fetch(url + preferencePath(scope), {
        headers: auth(instance),
    });
    expect(response.status).toBe(200);
    return parseCategorySelectionSnapshot(await response.json());
}
async function update(
    url: string,
    snapshot: CategorySelectionSnapshot,
    changes: { categoryId: string; enabled: boolean | null }[],
    defaultEnabled?: boolean
) {
    const response = await fetch(url + preferencePath(snapshot.address.scope), {
        method: 'PATCH',
        headers: {
            ...auth(snapshot.address.instanceId),
            'Content-Type': 'application/json',
            'If-Match': snapshot.etag,
        },
        body: JSON.stringify({
            sourceIncarnation: snapshot.address.sourceIncarnation,
            changes,
            ...(defaultEnabled === undefined ? {} : { defaultEnabled }),
        }),
    });
    expect(response.status).toBe(200);
    return parseCategorySelectionSnapshot(await response.json());
}
async function catalogue(
    url: string,
    instance: string,
    query: string,
    snapshot?: CategorySelectionSnapshot
) {
    const current = await fetch(url + '/v1/playlists/synthetic', {
        headers: auth(instance),
    });
    expect(current.ok).toBe(true);
    const sourceTag = current.headers.get('etag') ?? '';
    await current.arrayBuffer();
    const scoped = snapshot
        ? '&scope=' +
          encodeURIComponent(snapshot.address.scope) +
          '&categorySelectionEtag=' +
          encodeURIComponent(snapshot.etag)
        : '';
    return fetch(url + '/v1/playlists/synthetic/catalog?' + query + scoped, {
        headers: { ...auth(instance), 'If-Match': sourceTag },
    });
}
async function page(
    url: string,
    instance: string,
    query: string,
    snapshot?: CategorySelectionSnapshot
) {
    const response = await catalogue(url, instance, query, snapshot);
    expect(response.status).toBe(200);
    const result = (await response.json()) as XtreamCataloguePage;
    if (snapshot) expect(result.categorySelectionEtag).toBe(snapshot.etag);
    return result;
}

describe('server catalogue category visibility before search and pagination', () => {
    it('applies effective shared/named visibility to counts, rows, facets, title search and selected categories without rebuilding the index', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const viewer = storage.profiles.create({
                name: 'Synthetic viewer',
                pinHash: null,
            }).scope;
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            const id = storage.database.instanceId;
            await withServer(app(storage, transport), async (url) => {
                expect(
                    (await (await fetch(url + '/v1/instance')).json())
                        .capabilities
                ).toContain(CATEGORY_SELECTION_CATALOGUE_CAPABILITY);
                const initial = await preferences(url, id);
                const shared = await update(
                    url,
                    initial,
                    [{ categoryId: '1', enabled: true }],
                    false
                );
                const cold = await page(
                    url,
                    id,
                    artworkQuery + '&cacheOnly=1',
                    shared
                );
                expect(cold).toMatchObject({ lookup: true, uncached: true });
                expect(transport.requests).toHaveLength(0);
                const first = await page(url, id, 'sort=provider', shared);
                const second = await page(
                    url,
                    id,
                    'sort=provider&page=1',
                    shared
                );
                expect(first.total).toBe(50);
                expect(first.items).toHaveLength(40);
                expect(second.items).toHaveLength(10);
                expect(second.items[0].stream_id).toBe(41);
                expect(first.categories).toEqual([
                    { id: '1', name: 'Synthetic category A' },
                ]);
                expect(
                    (await page(url, id, 'q=synthetic+title', shared)).total
                ).toBe(50);
                expect(
                    (
                        await page(
                            url,
                            id,
                            'q=synthetic+title&category=2',
                            shared
                        )
                    ).total
                ).toBe(0);
                expect(
                    (await page(url, id, 'category=2', shared)).items
                ).toEqual([]);
                expect((await page(url, id, 'sort=provider')).total).toBe(50);
                // Explicit artwork lookup is not browsing; Favorites/History remain intact.
                const artwork = await page(url, id, artworkQuery, shared);
                expect(artwork.lookup).toBe(true);
                expect(artwork.items[0]).toMatchObject({
                    stream_id: 51,
                    stream_icon: 'https://art.invalid/poster.png',
                });
                const inherited = await preferences(url, id, viewer);
                const named = await update(url, inherited, [
                    { categoryId: '2', enabled: true },
                    { categoryId: '1', enabled: false },
                ]);
                const own = await page(
                    url,
                    id,
                    'sort=provider&q=synthetic',
                    named
                );
                expect(own.total).toBe(35);
                expect(own.items[0].stream_id).toBe(51);
                expect(own.categories).toEqual([
                    { id: '2', name: 'Synthetic category B' },
                ]);
                expect(own.revision).toBe(first.revision);
                expect(
                    (await page(url, id, 'sort=provider', shared)).total
                ).toBe(50);
                expect(
                    (
                        await catalogue(
                            url,
                            id,
                            'scope=' + encodeURIComponent(viewer)
                        )
                    ).status
                ).toBe(428);
                expect(
                    (
                        await catalogue(
                            url,
                            id,
                            'categorySelectionEtag=' +
                                encodeURIComponent(shared.etag)
                        )
                    ).status
                ).toBe(400);
                expect(
                    (await catalogue(url, id, 'sort=provider', initial)).status
                ).toBe(412);
                const hidden = await update(url, shared, [
                    { categoryId: '1', enabled: null },
                ]);
                expect(
                    await page(url, id, 'q=synthetic', hidden)
                ).toMatchObject({
                    items: [],
                    categories: [],
                    total: 0,
                });
                expect(transport.requests).toHaveLength(2);
            });
        }));

    it('refuses scoped catalogue reads without authenticated storage', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const id = storage.database.instanceId;
            const transport = new StubHttpClient();
            transport.queueResponse(list);
            transport.queueResponse(categories);
            const server = createWebBackendApp({
                storage,
                httpClient: transport,
                resolveHostname: resolvePublicHost,
            });
            await withServer(server, async (url) => {
                const { capabilities } = await (
                    await fetch(url + '/v1/instance')
                ).json();
                expect(capabilities).not.toContain(
                    CATEGORY_SELECTION_CATALOGUE_CAPABILITY
                );
                const scoped = await catalogue(
                    url,
                    id,
                    'scope=shared&categorySelectionEtag=%22test%22'
                );
                expect(scoped.status).toBe(404);
                expect((await catalogue(url, id, 'scope=invalid')).status).toBe(
                    400
                );
                const legacy = await page(
                    url,
                    id,
                    artworkQuery + '&cacheOnly=1'
                );
                expect(legacy.uncached).toBe(true);
                expect(legacy.categorySelectionEtag).toBeUndefined();
                expect(transport.requests).toHaveLength(0);
                const ordinary = await page(url, id, 'kind=movie&limit=40');
                expect(ordinary.categorySelectionEtag).toBeUndefined();
                expect(ordinary.total).toBe(list.length);
                expect(ordinary.items).toHaveLength(40);
                expect(transport.requests).toHaveLength(2);
            });
        }));

    it('rejects a malformed stored URL before querying the provider', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(
                { ...source, serverUrl: 'invalid synthetic address' },
                { keepPayload: false }
            );
            const transport = new StubHttpClient();
            const id = storage.database.instanceId;
            await withServer(app(storage, transport), async (url) => {
                const response = await catalogue(url, id, 'sort=provider');
                expect(response.status).toBe(400);
                expect(
                    (
                        await fetch(url + preferencePath('shared'), {
                            headers: auth(id),
                        })
                    ).status
                ).toBe(400);
                expect(transport.requests).toHaveLength(0);
            });
        }));

    it('keeps ambiguous decimal aliases distinct and fences selections on source replacement', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            const transport = new StubHttpClient();
            const titles = [
                {
                    stream_id: 1,
                    name: 'Synthetic leading zero',
                    category_id: '007',
                },
                {
                    stream_id: 2,
                    name: 'Synthetic plain decimal',
                    category_id: '7',
                },
            ];
            const facets = [
                { category_id: '007', category_name: 'Leading zero' },
                { category_id: '7', category_name: 'Plain decimal' },
            ];
            transport.queueResponse(titles);
            transport.queueResponse(facets);
            transport.queueResponse(titles);
            transport.queueResponse(facets);
            const id = storage.database.instanceId;
            await withServer(app(storage, transport), async (url) => {
                const initial = await preferences(url, id);
                const leading = await update(
                    url,
                    initial,
                    [{ categoryId: '007', enabled: true }],
                    false
                );
                const selected = await page(url, id, 'q=synthetic', leading);
                expect(selected.items.map((item) => item.stream_id)).toEqual([
                    1,
                ]);
                expect(
                    selected.categories.map((category) => category.id)
                ).toEqual(['007']);
                expect((await page(url, id, 'category=7', leading)).total).toBe(
                    0
                );
                const plain = await update(url, leading, [
                    { categoryId: '007', enabled: false },
                    { categoryId: '7', enabled: true },
                ]);
                const other = await page(url, id, 'category=7', plain);
                expect(other.items.map((item) => item.stream_id)).toEqual([2]);
                expect(other.categories.map((category) => category.id)).toEqual(
                    ['7']
                );
                expect((await page(url, id, 'category=007', plain)).total).toBe(
                    0
                );
                storage.playlists.upsert(
                    { ...source, username: 'replacement-user' },
                    { keepPayload: false }
                );
                const replacement = await preferences(url, id);
                expect(replacement.address.sourceIncarnation).not.toBe(
                    plain.address.sourceIncarnation
                );
                expect(replacement.baseline.revision).toBe(0);
                expect(
                    (await catalogue(url, id, 'q=synthetic', plain)).status
                ).toBe(412);
                const fresh = await page(url, id, 'q=synthetic', replacement);
                expect(
                    fresh.items.map((item) => item.stream_id).sort()
                ).toEqual([1, 2]);
                expect(fresh.categories.map((category) => category.id)).toEqual(
                    ['007', '7']
                );
                expect(transport.requests).toHaveLength(4);
            });
        }));

    it.each(['scoped page', 'unscoped artwork'] as const)(
        'checks a visibility edit during the worker build for %s',
        (request) =>
            withTempStorage(async (storage) => {
                storage.playlists.upsert(source, { keepPayload: false });
                let release: (() => void) | undefined;
                let started: (() => void) | undefined;
                const gate = new Promise<void>((resolve) => {
                    release = resolve;
                });
                const seen = new Promise<void>((resolve) => {
                    started = resolve;
                });
                let requests = 0;
                const transport: WebBackendHttpClient = {
                    async get<T>(
                        _url: string,
                        options?: ProviderTransportOptions
                    ): Promise<WebBackendHttpResponse<T>> {
                        requests++;
                        const isTitles =
                            options?.params?.action === 'get_vod_streams';
                        if (isTitles) {
                            started?.();
                            await gate;
                        }
                        return {
                            data: (isTitles ? list : categories) as T,
                            status: 200,
                            headers: {},
                        };
                    },
                };
                const id = storage.database.instanceId;
                await withServer(app(storage, transport), async (url) => {
                    expect(
                        (await (await fetch(url + '/v1/instance')).json())
                            .capabilities
                    ).toContain(CATEGORY_SELECTION_CATALOGUE_CAPABILITY);
                    const initial = await preferences(url, id);
                    const pending =
                        request === 'scoped page'
                            ? catalogue(url, id, 'sort=provider', initial)
                            : catalogue(url, id, artworkQuery);
                    let changed: CategorySelectionSnapshot;
                    try {
                        expect(
                            await Promise.race([seen, pending])
                        ).toBeUndefined();
                        changed = await update(url, initial, [
                            { categoryId: '2', enabled: false },
                        ]);
                    } finally {
                        release?.();
                        await Promise.allSettled([pending]);
                    }
                    const response = await pending;
                    if (request === 'scoped page') {
                        expect(response.status).toBe(412);
                    } else {
                        expect(response.status).toBe(200);
                        expect(await response.json()).toMatchObject({
                            lookup: true,
                            items: [{ stream_id: 51 }],
                        });
                    }
                    expect(
                        (await page(url, id, 'sort=provider', changed)).total
                    ).toBe(50);
                    expect(requests).toBe(2);
                });
            }),
        30_000
    );
});
