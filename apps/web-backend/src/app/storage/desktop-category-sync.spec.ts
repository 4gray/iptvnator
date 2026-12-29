import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import { createWebBackendApp } from '../web-backend-app';
import {
    StubHttpClient,
    resolvePublicHost,
    withServer,
} from '../web-backend-app.spec-helpers';
import { withTempStorage } from './server-storage.spec-helpers';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
// eslint-disable-next-line @nx/enforce-module-boundaries -- exercise actual desktop SQLite and hosted server together.
import {
    getCategories,
    getAllCategories,
    saveCategories,
} from '../../../../electron-backend/src/app/database/operations/category.operations';
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    getContent,
    searchContent,
    saveContent,
} from '../../../../electron-backend/src/app/database/operations/content.operations';
// eslint-disable-next-line @nx/enforce-module-boundaries -- exercise authorized desktop refresh.
import { armXtreamCatalogMerge } from '../../../../electron-backend/src/app/database/operations/xtream-catalog-merge-state';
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
describe('desktop and TV share server category choices with exact raw provider keys', () => {
    jest.setTimeout(30000);
    it('recovers old desktop categories, saves shared baseline, and preserves independent profile overrides and content', () =>
        withTempStorage(async (storage) => {
            storage.playlists.upsert(source, { keepPayload: false });
            storage.profiles.household.setEnabled(true);
            const viewer = storage.profiles.create({
                name: 'Synthetic viewer',
                pinHash: null,
            }).scope;
            const transport = new StubHttpClient();
            transport.queueResponse([
                {
                    stream_id: 100,
                    name: 'Synthetic French',
                    category_id: '007',
                },
                { stream_id: 200, name: 'Synthetic other', category_id: '8' },
            ]);
            transport.queueResponse(categories);
            const sqlite = new Database(':memory:');
            hooks.createTables(sqlite);
            const db = drizzle(sqlite, { schema });
            db.insert(schema.playlists)
                .values({ id: 'synthetic', name: 'synthetic', type: 'xtream' })
                .run();
            db.insert(schema.categories)
                .values([
                    {
                        id: 1,
                        playlistId: 'synthetic',
                        name: 'French',
                        type: 'movies',
                        xtreamId: 7,
                    },
                    {
                        id: 2,
                        playlistId: 'synthetic',
                        name: 'Other',
                        type: 'movies',
                        xtreamId: 8,
                        hidden: true,
                    },
                ])
                .run();
            db.insert(schema.content)
                .values([
                    {
                        categoryId: 1,
                        xtreamId: 100,
                        title: 'Synthetic French',
                        type: 'movie',
                    },
                    {
                        categoryId: 2,
                        xtreamId: 200,
                        title: 'Synthetic other',
                        type: 'movie',
                    },
                ])
                .run();
            try {
                const before = sqlite
                    .prepare(
                        'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                    )
                    .all();
                await saveCategories(db, 'synthetic', categories, 'movies');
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
                        const read = async (scope: string) =>
                            (await (
                                await fetch(route(scope), { headers })
                            ).json()) as CategorySelectionSnapshot;
                        const edit = async (
                            snapshot: CategorySelectionSnapshot,
                            changes: { categoryId: string; enabled: boolean }[],
                            defaultEnabled?: boolean
                        ) => {
                            const res = await fetch(
                                route(snapshot.address.scope),
                                {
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
                                }
                            );
                            expect(res.status).toBe(200);
                            return (await res.json()) as CategorySelectionSnapshot;
                        };
                        // Real old numeric desktop rows were retained; the witnessed
                        // raw IDs, not numeric aliases, form the initial explicit import.
                        const legacyRows = await getAllCategories(
                            db,
                            'synthetic',
                            'movies'
                        );
                        const witnessed = legacyRows.map((row) => {
                            if (!('rawCategoryId' in row))
                                throw new Error(
                                    'Missing exact category identity'
                                );
                            return row;
                        });
                        expect(
                            witnessed.map((row) => [
                                row.rawCategoryId,
                                row.hidden,
                            ])
                        ).toEqual([
                            ['007', false],
                            ['8', true],
                        ]);
                        const initial = await read('shared');
                        expect(initial.baseline.revision).toBe(0);
                        const shared = await edit(
                            initial,
                            witnessed
                                .filter((row) => row.hidden)
                                .map((row) => ({
                                    categoryId: row.rawCategoryId!,
                                    enabled: false,
                                })),
                            true
                        );
                        const inherited = await read(viewer);
                        // Recovering category metadata alone must not grant stale content.
                        expect(
                            (
                                await getCategories(
                                    db,
                                    'synthetic',
                                    'movies',
                                    undefined,
                                    shared
                                )
                            ).map((c) => c.rawCategoryId)
                        ).toEqual(['007']);
                        expect(
                            await getContent(
                                db,
                                'synthetic',
                                'movie',
                                undefined,
                                shared
                            )
                        ).toEqual([]);
                        expect(
                            await searchContent(
                                db,
                                'synthetic',
                                'synthetic',
                                ['movie'],
                                true,
                                undefined,
                                { categorySelections: [shared] }
                            )
                        ).toEqual([]);
                        armXtreamCatalogMerge(db, 'synthetic', ['movie']);
                        await saveCategories(
                            db,
                            'synthetic',
                            categories,
                            'movies'
                        );
                        await saveContent(
                            db,
                            'synthetic',
                            [
                                {
                                    stream_id: 100,
                                    name: 'Synthetic French',
                                    category_id: '007',
                                },
                                {
                                    stream_id: 200,
                                    name: 'Synthetic other',
                                    category_id: '8',
                                },
                            ],
                            'movie'
                        );

                        const compare = async (
                            snapshot: CategorySelectionSnapshot,
                            title: string,
                            category: string
                        ) => {
                            expect(
                                (
                                    await getCategories(
                                        db,
                                        'synthetic',
                                        'movies',
                                        undefined,
                                        snapshot
                                    )
                                ).map((c) => c.rawCategoryId)
                            ).toEqual([category]);
                            expect(
                                (
                                    await getContent(
                                        db,
                                        'synthetic',
                                        'movie',
                                        undefined,
                                        snapshot
                                    )
                                ).map((c) => c.title)
                            ).toEqual([title]);
                            expect(
                                (
                                    await searchContent(
                                        db,
                                        'synthetic',
                                        'synthetic',
                                        ['movie'],
                                        true,
                                        undefined,
                                        { categorySelections: [snapshot] }
                                    )
                                ).map((c) => c.title)
                            ).toEqual([title]);
                            const params = new URLSearchParams({
                                kind: 'movie',
                                limit: '40',
                                q: 'synthetic',
                                scope: snapshot.address.scope,
                                categorySelectionEtag: snapshot.etag,
                            });
                            const tv = await fetch(
                                url +
                                    '/v1/playlists/synthetic/catalog?' +
                                    params,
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
                        const override = await edit(inherited, [
                            { categoryId: '007', enabled: false },
                            { categoryId: '8', enabled: true },
                        ]);
                        await compare(override, 'Synthetic other', '8');
                        // A distinct desktop/Android refresh after the TV PATCH sees
                        // the same named preference and refuses the old revision.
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
                        await compare(
                            await read(viewer),
                            'Synthetic other',
                            '8'
                        );
                        await compare(
                            await read('shared'),
                            'Synthetic French',
                            '007'
                        );
                        expect(
                            sqlite
                                .prepare(
                                    'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                                )
                                .all()
                        ).toEqual(before);
                        expect(transport.requests).toHaveLength(2);
                    }
                );
            } finally {
                sqlite.close();
            }
        }));
});
