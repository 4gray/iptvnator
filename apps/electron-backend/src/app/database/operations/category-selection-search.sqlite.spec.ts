import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import {
    CONTENT_TITLE_FTS_MIGRATION_KEY,
    contentTitleFtsStatement,
} from '@iptvnator/shared/database/content-title-fts';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import type { AppDatabase } from '../database.types';
import { setParentalLockActive } from '../parental-lock-state';
import {
    getCategories,
    getAllCategories,
    saveCategories,
} from './category.operations';
import {
    getContent,
    getContentHead,
    globalSearch,
    searchContent,
    saveContent,
} from './content.operations';
import { mergeXtreamCategories } from './xtream-category-merge';
import { armXtreamCatalogMerge } from './xtream-catalog-merge-state';

const snapshot = (
    sourceId = 'a',
    provider: 'xtream' | 'm3u' = 'xtream'
): CategorySelectionSnapshot => ({
    version: 1,
    address: {
        instanceId: 'instance',
        sourceId,
        sourceIncarnation: 'incarnation',
        provider,
        section: 'live',
        scope: 'shared',
    },
    baseline: {
        revision: 1,
        defaultEnabled: false,
        choices: [
            { categoryId: '20', enabled: true },
            { categoryId: '30', enabled: true },
        ],
    },
    overrides: null,
    etag: '"revision1"',
});

describe('category selection before local search candidate limits', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;
    beforeEach(() => {
        sqlite = new Database(':memory:');
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
        db.insert(schema.playlists)
            .values([
                { id: 'a', name: 'A', type: 'xtream' },
                { id: 'b', name: 'B', type: 'xtream' },
            ])
            .run();
        db.insert(schema.categories)
            .values([
                {
                    id: 1,
                    playlistId: 'a',
                    type: 'live',
                    xtreamId: 10,
                    rawCategoryId: '10',
                    name: 'Suppressed',
                },
                {
                    id: 2,
                    playlistId: 'a',
                    type: 'live',
                    xtreamId: 20,
                    rawCategoryId: '20',
                    name: 'Selected',
                    hidden: true,
                },
                {
                    id: 3,
                    playlistId: 'a',
                    type: 'live',
                    xtreamId: 30,
                    rawCategoryId: '30',
                    name: 'Locked',
                    locked: true,
                },
                {
                    id: 4,
                    playlistId: 'b',
                    type: 'live',
                    xtreamId: 20,
                    rawCategoryId: '20',
                    name: 'Other source',
                },
            ])
            .run();
        const insert = sqlite.prepare(
            'INSERT INTO content (category_id, xtream_id, title, type) VALUES (?, ?, ?, ?)'
        );
        sqlite.transaction(() => {
            for (let i = 0; i < 5100; i++)
                insert.run(
                    1,
                    i,
                    'TV Aurora A ' + String(i).padStart(5, '0'),
                    'live'
                );
            insert.run(2, 100000, 'TV Aurora Z 1', 'live');
            insert.run(2, 100001, 'TV Aurora Z 2', 'live');
            insert.run(3, 100002, 'TV Aurora Locked', 'live');
            insert.run(4, 100003, 'TV Aurora Other Source', 'live');
        })();
        sqlite.exec(
            'UPDATE content SET raw_category_id = (SELECT raw_category_id FROM categories WHERE categories.id = content.category_id)'
        );
        sqlite.exec(contentTitleFtsStatement(false));
        sqlite.exec(
            "INSERT INTO content_title_fts(content_title_fts) VALUES ('rebuild')"
        );
        sqlite
            .prepare('INSERT OR REPLACE INTO app_state(key,value) VALUES (?,?)')
            .run(CONTENT_TITLE_FTS_MIGRATION_KEY, 'done');
        setParentalLockActive(true);
    });
    afterEach(() => {
        setParentalLockActive(false);
        sqlite.close();
    });
    it.each(['tv', 'aurora'])(
        'filters before prefix and FTS candidate limits: %s',
        async (term) => {
            const options = { categorySelections: [snapshot()], limit: 1 };
            const first = await globalSearch(
                db,
                term,
                ['live'],
                true,
                ['xtream'],
                options
            );
            const second = await globalSearch(
                db,
                term,
                ['live'],
                true,
                ['xtream'],
                { ...options, offset: 1 }
            );
            expect(first.map((x) => x.title)).toEqual(['TV Aurora Z 1']);
            expect(second.map((x) => x.title)).toEqual(['TV Aurora Z 2']);
            expect(
                await globalSearch(db, term, ['live'], false, ['xtream'], {
                    categorySelections: [],
                })
            ).toEqual([]);
            expect(
                sqlite.prepare('SELECT COUNT(*) AS count FROM content').get()
            ).toEqual({ count: 5104 });
        }
    );
    it('keeps content-scan fallback and in-playlist search constrained by the same policy', async () => {
        const policy = { categorySelections: [snapshot()] };
        expect(
            (
                await searchContent(
                    db,
                    'a',
                    'aurora',
                    ['live'],
                    true,
                    undefined,
                    policy
                )
            ).map((x) => x.title)
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
        sqlite.exec('DROP TABLE content_title_fts');
        expect(
            (
                await globalSearch(
                    db,
                    'aurora',
                    ['live'],
                    true,
                    ['xtream'],
                    policy
                )
            ).map((x) => x.title)
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
        expect(
            (
                await searchContent(
                    db,
                    'a',
                    'aurora',
                    ['live'],
                    true,
                    undefined,
                    policy
                )
            ).map((x) => x.title)
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
    });
    it('filters the provisional movie page before limits with exact linked policy and independent locks', async () => {
        db.insert(schema.categories)
            .values([
                {
                    id: 10,
                    playlistId: 'a',
                    type: 'movies',
                    xtreamId: 7,
                    rawCategoryId: '007',
                    name: 'Exact',
                    hidden: true,
                },
                {
                    id: 11,
                    playlistId: 'a',
                    type: 'movies',
                    xtreamId: 8,
                    rawCategoryId: '8',
                    name: 'Unselected',
                },
                {
                    id: 12,
                    playlistId: 'a',
                    type: 'movies',
                    xtreamId: 9,
                    rawCategoryId: '',
                    name: 'Ambiguous',
                },
                {
                    id: 13,
                    playlistId: 'a',
                    type: 'movies',
                    xtreamId: 10,
                    rawCategoryId: '10',
                    name: 'Locked',
                    locked: true,
                },
                {
                    id: 14,
                    playlistId: 'b',
                    type: 'movies',
                    xtreamId: 7,
                    rawCategoryId: '007',
                    name: 'Other source',
                },
            ])
            .run();
        db.insert(schema.content)
            .values([
                {
                    id: 10001,
                    categoryId: 10,
                    rawCategoryId: '007',
                    xtreamId: 1,
                    title: 'Selected',
                    type: 'movie',
                    added: '10',
                },
                {
                    id: 10002,
                    categoryId: 11,
                    rawCategoryId: '8',
                    xtreamId: 2,
                    title: 'Unselected',
                    type: 'movie',
                    added: '20',
                },
                {
                    id: 10003,
                    categoryId: 12,
                    rawCategoryId: '',
                    xtreamId: 3,
                    title: 'Ambiguous',
                    type: 'movie',
                    added: '30',
                },
                {
                    id: 10004,
                    categoryId: 13,
                    rawCategoryId: '10',
                    xtreamId: 4,
                    title: 'Locked',
                    type: 'movie',
                    added: '40',
                },
                {
                    id: 10005,
                    categoryId: 14,
                    rawCategoryId: '007',
                    xtreamId: 5,
                    title: 'Other',
                    type: 'movie',
                    added: '50',
                },
                {
                    id: 10006,
                    categoryId: 10,
                    rawCategoryId: '7',
                    xtreamId: 6,
                    title: 'Stale raw proof',
                    type: 'movie',
                    added: '60',
                },
            ])
            .run();
        sqlite
            .prepare('INSERT INTO app_state(key,value) VALUES (?,?)')
            .run('xtream-import-status:a:movie', 'completed');
        sqlite
            .prepare('INSERT INTO app_state(key,value) VALUES (?,?)')
            .run('xtream-import-status:b:movie', 'completed');
        const selected: CategorySelectionSnapshot = {
            ...snapshot(),
            address: { ...snapshot().address, section: 'movie' },
            baseline: {
                revision: 2,
                defaultEnabled: false,
                choices: [
                    { categoryId: '007', enabled: true },
                    { categoryId: '10', enabled: true },
                ],
            },
        };
        expect(
            (await getContentHead(db, 'a', 'movie', 1, selected)).map(
                (r) => r.title
            )
        ).toEqual(['Selected']);
        expect(
            (await getContent(db, 'a', 'movie', undefined, selected)).map(
                (r) => r.title
            )
        ).toEqual(['Selected']);
        expect(await getContentHead(db, 'b', 'movie', 5, selected)).toEqual([]);
        expect(await getContentHead(db, 'a', 'movie', 5, snapshot())).toEqual(
            []
        );
        const numeric = {
            ...selected,
            baseline: {
                ...selected.baseline,
                choices: [{ categoryId: '7', enabled: true }],
            },
        };
        expect(await getContentHead(db, 'a', 'movie', 5, numeric)).toEqual([]);
        sqlite
            .prepare('UPDATE app_state SET value=? WHERE key=?')
            .run('idle', 'xtream-import-status:a:movie');
        expect(await getContentHead(db, 'a', 'movie', 5, selected)).toEqual([]);
    });
    it('preserves retained rows while invalidating changed or ambiguous raw identity during refresh', async () => {
        const rowsBefore = sqlite
            .prepare(
                'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
            )
            .all();
        await mergeXtreamCategories(db, 'a', 'live', [
            {
                playlistId: 'a',
                type: 'live',
                xtreamId: 10,
                rawCategoryId: '010',
                name: 'Suppressed',
                providerOrder: 2,
                hidden: false,
                locked: false,
            },
            {
                playlistId: 'a',
                type: 'live',
                xtreamId: 20,
                rawCategoryId: '20',
                name: 'Selected',
                providerOrder: 1,
                hidden: true,
                locked: false,
            },
            {
                playlistId: 'a',
                type: 'live',
                xtreamId: 30,
                rawCategoryId: '',
                name: 'Locked',
                providerOrder: 3,
                hidden: false,
                locked: true,
            },
            {
                playlistId: 'a',
                type: 'live',
                xtreamId: 40,
                rawCategoryId: '040',
                name: 'New',
                providerOrder: 4,
                hidden: false,
                locked: false,
            },
        ]);
        const rows = await getAllCategories(db, 'a', 'live');
        expect(rows.find((r) => r.xtream_id === 10)).toMatchObject({
            id: 1,
            rawCategoryId: '010',
        });
        expect(rows.find((r) => r.xtream_id === 20)).toMatchObject({
            id: 2,
            rawCategoryId: '20',
            hidden: true,
        });
        expect(rows.find((r) => r.xtream_id === 30)).toMatchObject({
            id: 3,
            rawCategoryId: '',
            locked: true,
        });
        expect(rows.find((r) => r.xtream_id === 40)?.rawCategoryId).toBe('040');
        const retained = sqlite
            .prepare(
                'SELECT raw_category_id FROM content WHERE category_id IN (1, 3) ORDER BY id'
            )
            .all();
        expect(retained).not.toHaveLength(0);
        expect(
            retained.every(
                (row) =>
                    (row as { raw_category_id: unknown }).raw_category_id ===
                    null
            )
        ).toBe(true);
        const newRaw = {
            ...snapshot(),
            baseline: {
                revision: 2,
                defaultEnabled: false,
                choices: [{ categoryId: '010', enabled: true }],
            },
        };
        expect(await getContent(db, 'a', 'live', undefined, newRaw)).toEqual(
            []
        );
        expect(
            sqlite
                .prepare(
                    'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                )
                .all()
        ).toEqual(rowsBefore);
    });
    it('refuses duplicate and mixed-incarnation policy fragments', async () => {
        const second = snapshot();
        expect(
            await globalSearch(db, 'aurora', ['live'], false, ['xtream'], {
                categorySelections: [snapshot(), second],
            })
        ).toEqual([]);
        const divergent = {
            ...second,
            address: {
                ...second.address,
                section: 'movie' as const,
                sourceIncarnation: 'different',
            },
        };
        await expect(
            globalSearch(db, 'aurora', ['live'], false, ['xtream'], {
                categorySelections: [snapshot(), divergent],
            })
        ).rejects.toThrow('Inconsistent category selection context');
    });
    it('preserves parental constraints, legacy sources, and source-specific catalogue read', async () => {
        expect(
            (await getCategories(db, 'a', 'live', undefined, snapshot())).map(
                (x) => x.name
            )
        ).toEqual(['Selected']);
        expect(
            (await getContent(db, 'a', 'live', undefined, snapshot())).map(
                (x) => x.title
            )
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
        expect(
            await getContent(db, 'b', 'live', undefined, snapshot())
        ).toEqual([]);
        const policy = {
            categorySelections: [snapshot()],
            categorySelectionLegacySources: [
                {
                    sourceId: 'b',
                    provider: 'xtream' as const,
                    section: 'live' as const,
                },
            ],
        };
        expect(
            (
                await globalSearch(
                    db,
                    'aurora',
                    ['live'],
                    false,
                    ['xtream'],
                    policy
                )
            ).map((x) => x.title)
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2', 'TV Aurora Other Source']);
    });

    const rawSelection = (
        defaultEnabled: boolean,
        categoryId: string,
        enabled: boolean
    ): CategorySelectionSnapshot => ({
        ...snapshot('raw'),
        baseline: {
            revision: 1,
            defaultEnabled,
            choices: [{ categoryId, enabled }],
        },
    });

    async function seedRaw(ids: string[]) {
        db.insert(schema.playlists)
            .values({ id: 'raw', name: 'Raw fixture', type: 'xtream' })
            .run();
        await saveCategories(
            db,
            'raw',
            ids.map((category_id) => ({
                category_id,
                category_name: 'Same Name',
            })),
            'live'
        );
        await saveContent(
            db,
            'raw',
            ids.map((category_id, index) => ({
                category_id,
                stream_id: 400000 + index,
                name: 'Synthetic ' + category_id,
            })),
            'live'
        );
    }
    const linkedTitles = async (policy: CategorySelectionSnapshot) =>
        (await getContent(db, 'raw', 'live', undefined, policy)).map(
            (x) => x.title
        );

    it.each(['007', '7'])(
        'keeps exact raw provider ID %s across selection defaults',
        async (raw) => {
            await seedRaw([raw]);
            const other = raw === '7' ? '007' : '7';
            expect(await linkedTitles(rawSelection(false, raw, true))).toEqual([
                'Synthetic ' + raw,
            ]);
            expect(
                await linkedTitles(rawSelection(false, other, true))
            ).toEqual([]);
            expect(await linkedTitles(rawSelection(true, raw, false))).toEqual(
                []
            );
            expect(
                await linkedTitles(rawSelection(true, other, false))
            ).toEqual(['Synthetic ' + raw]);
        }
    );
    it('quarantines collapsed raw aliases only in linked mode', async () => {
        await seedRaw(['007', '7']);
        expect(await linkedTitles(rawSelection(true, '007', false))).toEqual(
            []
        );
        expect(await linkedTitles(rawSelection(false, '7', true))).toEqual([]);
        expect(
            (await getContent(db, 'raw', 'live')).map((x) => x.title)
        ).toEqual(['Synthetic 007', 'Synthetic 7']);
    });
    it('does not revive numeric cache on category-only refresh and safely refreshes retained row', async () => {
        await seedRaw(['007']);
        const old = sqlite
            .prepare(
                "SELECT content.id, content.category_id FROM content JOIN categories ON content.category_id=categories.id WHERE playlist_id='raw'"
            )
            .get();
        sqlite.exec(
            "UPDATE content SET raw_category_id=NULL WHERE category_id IN (SELECT id FROM categories WHERE playlist_id='raw')"
        );
        sqlite.exec(
            "UPDATE categories SET raw_category_id=NULL WHERE playlist_id='raw'"
        );
        expect(await linkedTitles(rawSelection(true, '9', false))).toEqual([]);
        armXtreamCatalogMerge(db, 'raw', ['live']);
        await saveCategories(
            db,
            'raw',
            [{ category_id: '7', category_name: 'Same Name' }],
            'live'
        );
        expect(await linkedTitles(rawSelection(false, '7', true))).toEqual([]);
        await saveContent(
            db,
            'raw',
            [{ category_id: '7', stream_id: 400000, name: 'Synthetic 007' }],
            'live'
        );
        expect(await linkedTitles(rawSelection(false, '7', true))).toEqual([
            'Synthetic 007',
        ]);
        expect(await linkedTitles(rawSelection(false, '007', true))).toEqual(
            []
        );
        expect(
            sqlite
                .prepare(
                    "SELECT content.id, content.category_id FROM content JOIN categories ON content.category_id=categories.id WHERE playlist_id='raw'"
                )
                .get()
        ).toEqual(old);
    });

    it('does not transfer a retained linked media witness across a category-only rename', async () => {
        await seedRaw(['007']);
        const old = sqlite
            .prepare(
                "SELECT content.id, content.category_id FROM content JOIN categories ON content.category_id=categories.id WHERE playlist_id='raw'"
            )
            .get();
        const policy = rawSelection(false, '007', true);
        expect(await linkedTitles(policy)).toEqual(['Synthetic 007']);
        armXtreamCatalogMerge(db, 'raw', ['live']);
        await saveCategories(
            db,
            'raw',
            [{ category_id: '007', category_name: 'Renamed' }],
            'live'
        );
        expect(await linkedTitles(policy)).toEqual([]);
        await saveContent(
            db,
            'raw',
            [{ category_id: '007', stream_id: 400000, name: 'Synthetic 007' }],
            'live'
        );
        expect(await linkedTitles(policy)).toEqual(['Synthetic 007']);
        expect(
            sqlite
                .prepare(
                    "SELECT content.id, content.category_id FROM content JOIN categories ON content.category_id=categories.id WHERE playlist_id='raw'"
                )
                .get()
        ).toEqual(old);
    });

    it('does not grant retained content when collision resolves until authorized content refresh', async () => {
        await seedRaw(['007', '7']);
        armXtreamCatalogMerge(db, 'raw', ['live']);
        await saveCategories(
            db,
            'raw',
            [{ category_id: '7', category_name: 'Same Name' }],
            'live'
        );
        const policy = rawSelection(false, '7', true);
        const scans = async () => {
            expect(await linkedTitles(policy)).toEqual([]);
            expect(
                await searchContent(
                    db,
                    'raw',
                    'synthetic',
                    ['live'],
                    true,
                    undefined,
                    { categorySelections: [policy] }
                )
            ).toEqual([]);
            expect(
                await globalSearch(db, 'sy', ['live'], true, ['xtream'], {
                    categorySelections: [policy],
                    limit: 1,
                })
            ).toEqual([]);
        };
        await scans();
        await expect(
            saveContent(
                db,
                'raw',
                [{ category_id: '7', stream_id: 400001, name: 'Synthetic 7' }],
                'live',
                {
                    checkpoint: async () => {
                        throw new Error('Cancelled synthetic refresh');
                    },
                }
            )
        ).rejects.toThrow('Cancelled synthetic refresh');
        await scans();
        await saveContent(
            db,
            'raw',
            [{ category_id: '7', stream_id: 400001, name: 'Synthetic 7' }],
            'live'
        );
        expect(await linkedTitles(policy)).toEqual(['Synthetic 7']);
        expect(
            (
                await globalSearch(
                    db,
                    'synthetic',
                    ['live'],
                    true,
                    ['xtream'],
                    { categorySelections: [policy], limit: 1 }
                )
            ).map((x) => x.title)
        ).toEqual(['Synthetic 7']);
        expect(
            await globalSearch(db, 'synthetic', ['live'], true, ['xtream'], {
                categorySelections: [policy],
                limit: 1,
                offset: 1,
            })
        ).toEqual([]);
    });

    it('does not infer content proof across ambiguous duplicate stream identity', async () => {
        db.insert(schema.playlists)
            .values({ id: 'raw', name: 'Raw fixture', type: 'xtream' })
            .run();
        await saveCategories(
            db,
            'raw',
            [{ category_id: '7', category_name: 'Same Name' }],
            'live'
        );
        await saveContent(
            db,
            'raw',
            [
                { category_id: '7', stream_id: 400001, name: 'Synthetic 7' },
                {
                    category_id: '007',
                    stream_id: 400001,
                    name: 'Synthetic 007',
                },
            ],
            'live'
        );
        expect(await linkedTitles(rawSelection(false, '7', true))).toEqual([]);
        expect(
            (await getContent(db, 'raw', 'live')).map((x) => x.title)
        ).toEqual(['Synthetic 7']);
    });
    it('adds nullable proof columns to an old cache without rewriting row IDs or inferring raw values', async () => {
        await seedRaw(['007']);
        const rows = sqlite
            .prepare(
                "SELECT content.id,content.category_id,content.title FROM content JOIN categories ON categories.id=content.category_id WHERE playlist_id='raw'"
            )
            .all();
        sqlite.exec('ALTER TABLE content DROP COLUMN raw_category_id');
        sqlite.exec('ALTER TABLE categories DROP COLUMN raw_category_id');
        for (const statement of hooks.columnMigrationStatements.filter((s) =>
            s.includes('ADD COLUMN raw_category_id')
        ))
            sqlite.exec(statement);
        expect(await linkedTitles(rawSelection(true, '9', false))).toEqual([]);
        expect(
            (await getContent(db, 'raw', 'live')).map((x) => x.title)
        ).toEqual(['Synthetic 007']);
        expect(
            sqlite
                .prepare(
                    "SELECT content.id,content.category_id,content.title FROM content JOIN categories ON categories.id=content.category_id WHERE playlist_id='raw'"
                )
                .all()
        ).toEqual(rows);
        expect(
            sqlite
                .prepare(
                    "SELECT categories.raw_category_id AS category,content.raw_category_id AS content FROM content JOIN categories ON categories.id=content.category_id WHERE playlist_id='raw'"
                )
                .all()
        ).toEqual([{ category: null, content: null }]);
    });

    it('enriches migrated numeric-only rows without rewriting media; preserves leading zeros and refuses collisions', async () => {
        // Simulate a retained media witness from a previously collapsed alias.
        // Category-only evidence must not revive it, even if the raw ID matches.
        sqlite.exec(
            "UPDATE content SET raw_category_id='020' WHERE category_id=2"
        );
        sqlite.exec('ALTER TABLE categories DROP COLUMN raw_category_id');
        hooks.runMigrations(sqlite);
        expect(
            sqlite
                .prepare(
                    'SELECT count(*) n FROM categories WHERE raw_category_id IS NOT NULL'
                )
                .get()
        ).toEqual({ n: 0 });
        const before = sqlite
            .prepare(
                'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
            )
            .all();
        const raw = {
            ...snapshot(),
            baseline: {
                revision: 2,
                defaultEnabled: false,
                choices: [
                    { categoryId: '020', enabled: true },
                    { categoryId: '10', enabled: true },
                    { categoryId: '30', enabled: true },
                ],
            },
        };
        expect(await getContent(db, 'a', 'live', undefined, raw)).toEqual([]);
        await saveCategories(
            db,
            'a',
            [
                { category_id: '020', category_name: 'Selected' },
                { category_id: '10', category_name: 'Suppressed' },
                { category_id: '010', category_name: 'Suppressed alias' },
                { category_id: '30', category_name: 'Locked' },
            ],
            'live'
        );
        const rows = await getAllCategories(db, 'a', 'live');
        expect(rows.find((r) => r.xtream_id === 20)?.rawCategoryId).toBe('020');
        expect(rows.find((r) => r.xtream_id === 10)?.rawCategoryId).toBe('');
        expect(rows.find((r) => r.xtream_id === 30)?.locked).toBe(true);
        expect(
            (await getCategories(db, 'a', 'live', undefined, raw)).map(
                (r) => r.name
            )
        ).toEqual(['Selected']);
        expect(await getContent(db, 'a', 'live', undefined, raw)).toEqual([]);
        expect(
            sqlite
                .prepare(
                    'SELECT raw_category_id FROM content WHERE category_id=2 ORDER BY id'
                )
                .all()
        ).toEqual([{ raw_category_id: null }, { raw_category_id: null }]);
        expect(
            (
                await searchContent(
                    db,
                    'a',
                    'aurora',
                    ['live'],
                    true,
                    undefined,
                    { categorySelections: [raw] }
                )
            ).map((r) => r.title)
        ).toEqual([]);
        await saveCategories(
            db,
            'a',
            [
                { category_id: '10', category_name: 'Suppressed' },
                { category_id: '020', category_name: 'Selected' },
                { category_id: '30', category_name: 'Locked' },
            ],
            'live'
        );
        expect(
            (await getAllCategories(db, 'a', 'live')).find(
                (r) => r.xtream_id === 10
            )?.rawCategoryId
        ).toBe('');
        expect(
            sqlite
                .prepare(
                    'SELECT id,category_id,xtream_id,title FROM content ORDER BY id'
                )
                .all()
        ).toEqual(before);
        armXtreamCatalogMerge(db, 'a', ['live']);
        await saveCategories(
            db,
            'a',
            [
                { category_id: '020', category_name: 'Selected' },
                { category_id: '30', category_name: 'Locked' },
            ],
            'live'
        );
        await saveContent(
            db,
            'a',
            [
                {
                    category_id: '020',
                    stream_id: 100000,
                    name: 'TV Aurora Z 1',
                },
                {
                    category_id: '020',
                    stream_id: 100001,
                    name: 'TV Aurora Z 2',
                },
            ],
            'live'
        );
        expect(
            (await getContent(db, 'a', 'live', undefined, raw)).map(
                (r) => r.title
            )
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
        expect(
            (
                await searchContent(
                    db,
                    'a',
                    'aurora',
                    ['live'],
                    true,
                    undefined,
                    { categorySelections: [raw] }
                )
            ).map((r) => r.title)
        ).toEqual(['TV Aurora Z 1', 'TV Aurora Z 2']);
    });
});
