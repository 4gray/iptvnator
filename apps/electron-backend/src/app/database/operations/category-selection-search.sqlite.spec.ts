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
import { getContent, globalSearch, searchContent } from './content.operations';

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
