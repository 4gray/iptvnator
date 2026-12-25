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
} from './content.operations';
import { mergeXtreamCategories } from './xtream-category-merge';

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
    let traced: string[];
    beforeEach(() => {
        traced = [];
        sqlite = new Database(':memory:', {
            verbose: (statement) => traced.push(String(statement)),
        });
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
    it('finds identical one/two-character accent prefixes before source, selection and lock limits', async () => {
        const insert = sqlite.prepare(
            'INSERT INTO content(category_id, xtream_id, title, type) VALUES (?, ?, ?, ?)'
        );
        const visible = [
            'Ecole Alpha',
            '\u00c9cole Bravo',
            'E\u0301cole Charlie',
            'E\u00c7ole Delta',
            '\u00e9Coleg Echo',
        ];
        sqlite.transaction(() => {
            for (let i = 0; i < 5100; i++)
                insert.run(1, 200000 + i, 'Ecole suppressed ' + i, 'live');
            visible.forEach((title, i) =>
                insert.run(2, 300000 + i, title, 'live')
            );
            insert.run(3, 400000, '\u00c9cole Locked', 'live');
            insert.run(4, 400001, '\u00c9cole Other Source', 'live');
        })();
        const policy = { categorySelections: [snapshot()] };
        let previous: string[] | undefined;
        for (const term of [
            'ec',
            '\u00e9c',
            'E\u0301C',
            'e\u00e7',
            'e',
            '\u00e9',
        ]) {
            const rows = await globalSearch(
                db,
                term,
                ['live'],
                true,
                ['xtream'],
                { ...policy, limit: 20 }
            );
            const titles = rows.map((row) => row.title);
            expect([...titles].sort()).toEqual([...visible].sort());
            expect(new Set(titles).size).toBe(visible.length);
            if (previous && term.length > 1) expect(titles).toEqual(previous);
            if (term.length > 1) previous = titles;
            const one = await searchContent(
                db,
                'a',
                term,
                ['live'],
                true,
                undefined,
                policy
            );
            expect(one.map((row) => row.title).sort()).toEqual(
                [...visible].sort()
            );
            expect(
                await searchContent(
                    db,
                    'b',
                    term,
                    ['live'],
                    true,
                    undefined,
                    policy
                )
            ).toEqual([]);
        }
        const pages = await Promise.all(
            visible.map((_, offset) =>
                globalSearch(db, 'ec', ['live'], true, ['xtream'], {
                    ...policy,
                    limit: 1,
                    offset,
                })
            )
        );
        expect(pages.every((page) => page.length === 1)).toBe(true);
        expect(new Set(pages.flat().map((row) => row.title)).size).toBe(
            visible.length
        );
        const query = traced.find(
            (statement) =>
                statement.includes('UNION ALL') &&
                statement.includes('idx_content_title') &&
                statement.includes('GLOB')
        );
        expect(query).toBeDefined();
        const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${query}`).all() as {
            detail: string;
        }[];
        expect(
            plan.filter(({ detail }) =>
                /SEARCH c USING INDEX idx_content_title.*title>\?.*title<\?/.test(
                    detail
                )
            ).length
        ).toBe(query!.split('UNION ALL').length);
        expect(
            plan.some(({ detail }) =>
                /SCAN c USING INDEX idx_content_title/.test(detail)
            )
        ).toBe(false);
    });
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
                    xtreamId: 1,
                    title: 'Selected',
                    type: 'movie',
                    added: '10',
                },
                {
                    id: 10002,
                    categoryId: 11,
                    xtreamId: 2,
                    title: 'Unselected',
                    type: 'movie',
                    added: '20',
                },
                {
                    id: 10003,
                    categoryId: 12,
                    xtreamId: 3,
                    title: 'Ambiguous',
                    type: 'movie',
                    added: '30',
                },
                {
                    id: 10004,
                    categoryId: 13,
                    xtreamId: 4,
                    title: 'Locked',
                    type: 'movie',
                    added: '40',
                },
                {
                    id: 10005,
                    categoryId: 14,
                    xtreamId: 5,
                    title: 'Other',
                    type: 'movie',
                    added: '50',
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
            rawCategoryId: '',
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
    it('enriches migrated numeric-only rows without rewriting media; preserves leading zeros and refuses collisions', async () => {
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
    });
});
