import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import {
    parseCategorySelectionSnapshot,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import {
    getCategories,
    getAllCategories,
    saveCategories,
} from './category.operations';
import { getContent, searchContent, saveContent } from './content.operations';
import { armXtreamCatalogMerge } from './xtream-catalog-merge-state';
import { recoverRawCategoryIds } from './xtream-raw-category-evidence';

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

// Match the snapshots returned by the web backend's desktop-category-sync test.
describe('desktop category import and scoped movie browsing', () => {
    it('recovers exact provider keys and retains media through refresh and profile switches', async () => {
        const sqlite = new Database(':memory:');
        try {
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
            const before = sqlite
                .prepare(
                    'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                )
                .all();

            recoverRawCategoryIds(db, 'synthetic', categories, 'movies');
            // The import keeps the old local row IDs and uses the exact
            // provider keys for the shared selection.
            const legacyRows = await getAllCategories(
                db,
                'synthetic',
                'movies'
            );
            const witnessed = legacyRows.map((row) => {
                if (!('rawCategoryId' in row))
                    throw new Error('Missing exact category identity');
                return row;
            });
            expect(
                witnessed.map((row) => [row.rawCategoryId, row.hidden])
            ).toEqual([
                ['007', false],
                ['8', true],
            ]);

            const shared = parseCategorySelectionSnapshot({
                version: 1,
                address: {
                    instanceId: 'fixture-instance',
                    sourceId: 'synthetic',
                    sourceIncarnation: 'fixture-incarnation',
                    provider: 'xtream',
                    section: 'movie',
                    scope: 'shared',
                },
                baseline: {
                    revision: 1,
                    defaultEnabled: true,
                    choices: witnessed
                        .filter((row) => row.hidden)
                        .map((row) => ({
                            categoryId: row.rawCategoryId,
                            enabled: false,
                        })),
                },
                overrides: null,
                etag: '"shared-1"',
            });
            expect(shared.baseline).toEqual({
                revision: 1,
                defaultEnabled: true,
                choices: [{ categoryId: '8', enabled: false }],
            });
            const inherited = parseCategorySelectionSnapshot({
                ...shared,
                address: {
                    ...shared.address,
                    scope: 'profile:11111111-2222-3333-4444-555555555555',
                },
                overrides: { revision: 0, choices: [] },
                etag: '"viewer-0"',
            });
            const override = parseCategorySelectionSnapshot({
                ...inherited,
                overrides: { revision: 1, choices: profileChoices },
                etag: '"viewer-1"',
            });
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
                await getContent(db, 'synthetic', 'movie', undefined, shared)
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
                'movies',
                witnessed
                    .filter((row) => row.hidden)
                    .map((row) => row.xtream_id)
            );

            await saveContent(db, 'synthetic', streams, 'movie');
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
            };
            await compare(shared, 'Synthetic French', '007');
            await compare(inherited, 'Synthetic French', '007');
            await compare(override, 'Synthetic other', '8');
            // Verify both retained wire snapshots after serialization.
            const reread = (value: CategorySelectionSnapshot) =>
                parseCategorySelectionSnapshot(
                    JSON.parse(JSON.stringify(value))
                );
            await compare(reread(override), 'Synthetic other', '8');
            await compare(reread(shared), 'Synthetic French', '007');
            expect(await getAllCategories(db, 'synthetic', 'movies')).toEqual(
                legacyRows
            );
            expect(
                sqlite
                    .prepare(
                        'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                    )
                    .all()
            ).toEqual(before);
        } finally {
            sqlite.close();
        }
    });
});
