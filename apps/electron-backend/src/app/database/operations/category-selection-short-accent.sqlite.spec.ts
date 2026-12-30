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
import { globalSearch, searchContent } from './content.operations';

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

describe('accent-insensitive short prefixes before local search candidate limits', () => {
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
                    'TV Fixture A ' + String(i).padStart(5, '0'),
                    'live'
                );
            insert.run(2, 100000, 'TV Fixture Z 1', 'live');
            insert.run(2, 100001, 'TV Fixture Z 2', 'live');
            insert.run(3, 100002, 'TV Fixture Locked', 'live');
            insert.run(4, 100003, 'TV Fixture Other Source', 'live');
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
    it('preserves a non-Latin prefix and the other search words', async () => {
        const insert = sqlite.prepare(
            'INSERT INTO content(category_id, xtream_id, title, type, raw_category_id) VALUES (?, ?, ?, ?, ?)'
        );
        const title = '\u041c\u0410 Fixture 002';
        insert.run(2, 500001, title, 'live', '20');
        insert.run(2, 500002, 'MA Fixture 002', 'live', '20');
        insert.run(2, 500003, '\u041c\u0410 Sample 002', 'live', '20');
        const rows = await globalSearch(
            db,
            '\u043c\u0430 fixture',
            ['live'],
            true,
            ['xtream'],
            { categorySelections: [snapshot()] }
        );
        expect(rows.map((row) => row.title)).toEqual([title]);
    });
    it('reads channel visibility once per search across all accent variants', async () => {
        const prepare = jest.spyOn(sqlite, 'prepare');
        const visibilityReads = () =>
            prepare.mock.calls.filter(([text]) =>
                text.includes('$.channelVisibility')
            ).length;
        try {
            const policy = { categorySelections: [snapshot()] };
            await globalSearch(db, 'ec', ['live'], true, ['xtream'], policy);
            expect(visibilityReads()).toBe(1);
            prepare.mockClear();
            await searchContent(db, 'a', 'ec', ['live'], true);
            expect(visibilityReads()).toBe(1);
        } finally {
            prepare.mockRestore();
        }
    });
    it('keeps residual words within the SQLite variable limit across prefix variants', async () => {
        const title = 'UU Fixture 001';
        sqlite
            .prepare(
                'INSERT INTO content(category_id, xtream_id, title, type, raw_category_id) VALUES (?, ?, ?, ?, ?)'
            )
            .run(2, 500001, title, 'live', '20');
        // The 42 prefix variants must share the residual conditions. Repeating
        // their eight parameters per word in each arm would exceed 32,766.
        const term = 'uu' + ' \u00ed'.repeat(98);
        const rows = await globalSearch(db, term, ['live'], true, ['xtream'], {
            categorySelections: [snapshot()],
        }).catch(() => {
            // SQLite errors can include the entire generated SQL statement.
            throw new Error('SQLite could not execute the bound prefix search');
        });
        expect(rows.map((row) => row.title)).toEqual([title]);
    });
    it('seeks the title index for every bound prefix', async () => {
        let arms = 0;
        let plan: { detail: string }[] = [];
        const inspected = drizzle(sqlite, {
            schema,
            logger: {
                logQuery(query, params) {
                    if (!query.includes('idx_content_title')) return;
                    arms = query.split('UNION ALL').length;
                    plan = sqlite
                        .prepare<unknown[], { detail: string }>(
                            'EXPLAIN QUERY PLAN ' + query
                        )
                        .all(...params);
                },
            },
        });
        await globalSearch(inspected, 'ec', ['live'], true, ['xtream'], {
            categorySelections: [snapshot()],
        });
        expect(arms).toBeGreaterThan(1);
        expect(
            plan.filter(({ detail }) =>
                /SEARCH c USING INDEX idx_content_title.*title>\?.*title<\?/.test(
                    detail
                )
            ).length
        ).toBe(arms);
        expect(
            plan.some(({ detail }) =>
                /SCAN c USING INDEX idx_content_title/.test(detail)
            )
        ).toBe(false);
    });
    it('finds identical one/two-character accent prefixes before source, selection and lock limits', async () => {
        const insert = sqlite.prepare(
            'INSERT INTO content(category_id, xtream_id, title, type, raw_category_id) VALUES (?, ?, ?, ?, ?)'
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
                insert.run(
                    1,
                    200000 + i,
                    'Ecole suppressed ' + i,
                    'live',
                    '10'
                );
            visible.forEach((title, i) =>
                insert.run(2, 300000 + i, title, 'live', '20')
            );
            insert.run(3, 400000, '\u00c9cole Locked', 'live', '30');
            insert.run(4, 400001, '\u00c9cole Other Source', 'live', '20');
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
    });
});
