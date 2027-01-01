import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface SearchRun {
    ids: number[];
    plan: string[];
}

/** Runs the global search against real SQLite under Electron as Node. */
function runGlobalSearchScenario(): {
    ranked: SearchRun;
    legacy: SearchRun;
    tied: Record<'first' | 'again' | 'second' | 'both', number[]>;
} {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { globalSearch } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 201, name: 'Synthetic Films', type: 'movies' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 101, name: 'Synthetic Live', type: 'live' },
            { id: 3, playlistId: 'synthetic-b', xtreamId: 201, name: 'Synthetic Other Films', type: 'movies' },
        ]).run();
        // Titles of one length tie on rank, and the two sources interleave.
        db.insert(schema.content).values([
            { id: 10, categoryId: 1, xtreamId: 1, title: 'Synthetic Lantern Road', type: 'movie' },
            { id: 20, categoryId: 3, xtreamId: 1, title: 'Lantern', type: 'movie' },
            { id: 11, categoryId: 1, xtreamId: 2, title: 'Lantern', type: 'movie' },
            { id: 12, categoryId: 1, xtreamId: 3, title: 'Lanterns of the North', type: 'movie' },
            { id: 21, categoryId: 3, xtreamId: 2, title: 'Synthetic Lantern Hill', type: 'movie' },
            { id: 13, categoryId: 2, xtreamId: 4, title: 'Lantern Live', type: 'live' },
            { id: 22, categoryId: 3, xtreamId: 3, title: 'Greenlantern Stories', type: 'movie' },
            { id: 14, categoryId: 1, xtreamId: 5, title: 'Synthetic Harbour', type: 'movie' },
        ]).run();
        const prepare = sqlite.prepare.bind(sqlite);
        const run = async () => {
            const statements = [];
            sqlite.prepare = (text) => { statements.push(text); return prepare(text); };
            const rows = await globalSearch(db, 'lantern', ['live', 'movie', 'series'], false, ['xtream']);
            sqlite.prepare = prepare;
            const candidates = statements.find((text) => text.includes('content_title_fts MATCH'));
            const holes = (candidates.match(/\\?/g) ?? []).length;
            return {
                ids: rows.map((row) => row.id),
                plan: prepare('EXPLAIN QUERY PLAN ' + candidates).all(...Array(holes).fill(null)).map((step) => step.detail),
            };
        };
        // A switch exported in the developer's shell must not reach the first run.
        delete process.env['IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL'];
        const result = { ranked: await run() };
        process.env['IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL'] = '1';
        result.legacy = await run();
        delete process.env['IPTVNATOR_DISABLE_FTS_RANKED_SEARCH_POOL'];
        // More equally ranked titles than the pool holds: the cut falls among ties.
        const tied = Array.from({ length: 5200 }, (_, index) => ({
            id: 1000 + index, categoryId: 1, xtreamId: 1000 + index,
            title: 'Synthetic Beacon ' + String(index).padStart(4, '0'), type: 'movie',
        }));
        for (let start = 0; start < tied.length; start += 500) {
            db.insert(schema.content).values(tied.slice(start, start + 500)).run();
        }
        const page = async (offset, limit) =>
            (await globalSearch(db, 'beacon', ['movie'], false, ['xtream'], { limit, offset })).map((row) => row.id);
        result.tied = {
            first: await page(0, 50),
            again: await page(0, 50),
            second: await page(50, 50),
            both: await page(0, 100),
        };
        console.log(JSON.stringify(result));
        sqlite.close();
    `;

    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

describe('global search candidate pool on SQLite', () => {
    const result = runGlobalSearchScenario();
    const SORT_STEP = 'USE TEMP B-TREE FOR ORDER BY';

    it('returns exact titles first, then word starts, then inner matches', () => {
        expect(result.ranked.ids).toEqual([11, 20, 13, 12, 10, 21, 22]);
    });

    it('lets the title index serve the order, without sorting every match', () => {
        expect(result.ranked.plan[0]).toMatch(
            /^SCAN content_title_fts VIRTUAL TABLE/
        );
        expect(result.ranked.plan).not.toContain(SORT_STEP);
        // What the same query costs with a second order term.
        expect(result.legacy.plan).toContain(SORT_STEP);
    });

    it('returns the same results behind the kill switch', () => {
        expect(result.legacy.ids).toEqual(result.ranked.ids);
    });

    it('keeps one candidate pool across repeated searches and pages when the cut falls among ties', () => {
        const { first, again, second, both } = result.tied;

        expect(first).toHaveLength(50);
        expect(again).toEqual(first);
        expect(new Set([...first, ...second]).size).toBe(100);
        expect([...first, ...second]).toEqual(both);
    });
});
