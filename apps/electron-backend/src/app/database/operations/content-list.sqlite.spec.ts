import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Runs the list read against real SQLite under Electron as Node. */
function runContentListScenario(): {
    movies: number[];
    series: number[];
    live: number[];
    moviePositions: (number | null)[];
    otherSource: number[];
    typeFirstMovies: number[];
    typeFirstLive: number[];
    unlockedMovies: number[];
    plan: string[];
    typeFirstPlan: string[];
} {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { buildContentListQuery, getContent } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content-list.ts'))});
        const { setParentalLockActive } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/parental-lock-state.ts'))});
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
            { id: 1, playlistId: 'synthetic-a', xtreamId: 101, name: 'Synthetic Live', type: 'live' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 201, name: 'Synthetic Films A', type: 'movies' },
            { id: 3, playlistId: 'synthetic-a', xtreamId: 202, name: 'Synthetic Films B', type: 'movies' },
            { id: 4, playlistId: 'synthetic-a', xtreamId: 301, name: 'Synthetic Shows', type: 'series' },
            { id: 5, playlistId: 'synthetic-b', xtreamId: 201, name: 'Synthetic Other Films', type: 'movies' },
            { id: 6, playlistId: 'synthetic-b', xtreamId: 101, name: 'Synthetic Other Live', type: 'live' },
        ]).run();
        // Rows of the two sources interleave, and equal dates span categories.
        db.insert(schema.content).values([
            { id: 10, categoryId: 2, xtreamId: 1, title: 'Synthetic Film 1', type: 'movie', added: '1700000300' },
            { id: 11, categoryId: 3, xtreamId: 2, title: 'Synthetic Film 2', type: 'movie', added: '1700000100' },
            { id: 20, categoryId: 5, xtreamId: 1, title: 'Synthetic Other Film 1', type: 'movie', added: '1700000300' },
            { id: 12, categoryId: 3, xtreamId: 3, title: 'Synthetic Film 3', type: 'movie', added: '1700000300' },
            { id: 13, categoryId: 2, xtreamId: 4, title: 'Synthetic Film 4', type: 'movie', added: null, providerOrder: 3 },
            { id: 21, categoryId: 5, xtreamId: 2, title: 'Synthetic Other Film 2', type: 'movie', added: '1700000400' },
            { id: 14, categoryId: 2, xtreamId: 5, title: 'Synthetic Film 5', type: 'movie', added: '1700000200' },
            { id: 15, categoryId: 2, xtreamId: 6, title: 'Synthetic Film 6', type: 'movie', added: '1700000100' },
            { id: 30, categoryId: 4, xtreamId: 7, title: 'Synthetic Show 1', type: 'series', added: '1700000100' },
            { id: 31, categoryId: 4, xtreamId: 8, title: 'Synthetic Show 2', type: 'series', added: '1700000100' },
            { id: 42, categoryId: 1, xtreamId: 9, title: 'Synthetic Channel 2', type: 'live', added: '1700000900' },
            { id: 50, categoryId: 6, xtreamId: 9, title: 'Synthetic Other Channel', type: 'live', added: '1700000100' },
            { id: 41, categoryId: 1, xtreamId: 10, title: 'Synthetic Channel 1', type: 'live', added: '1700000100' },
            // A refresh that kept the rows placed these two channels itself.
            { id: 43, categoryId: 1, xtreamId: 11, title: 'Synthetic Channel 3', type: 'live', added: '1700000100', providerOrder: 7 },
            { id: 44, categoryId: 1, xtreamId: 12, title: 'Synthetic Channel 4', type: 'live', added: '1700000100', providerOrder: 41 },
        ]).run();
        const ids = async (source, type) => (await getContent(db, source, type)).map((row) => row.id);
        const planOf = (type) => {
            const query = buildContentListQuery(db, 'synthetic-a', type).toSQL();
            return sqlite.prepare('EXPLAIN QUERY PLAN ' + query.sql).all(...query.params)
                .map((step) => step.detail)
                .filter((detail) => /\\b(categories|content)\\b/.test(detail));
        };
        const result = {
            movies: await ids('synthetic-a', 'movie'),
            series: await ids('synthetic-a', 'series'),
            live: await ids('synthetic-a', 'live'),
            moviePositions: (await getContent(db, 'synthetic-a', 'movie')).map((row) => row.provider_order),
            otherSource: await ids('synthetic-b', 'movie'),
            plan: planOf('movie'),
        };
        process.env['IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ'] = '1';
        result.typeFirstMovies = await ids('synthetic-a', 'movie');
        result.typeFirstLive = await ids('synthetic-a', 'live');
        result.typeFirstPlan = planOf('movie');
        delete process.env['IPTVNATOR_DISABLE_SOURCE_FIRST_CATALOG_READ'];
        setParentalLockActive(true);
        sqlite.exec('UPDATE categories SET locked = 1 WHERE id = 3');
        result.unlockedMovies = await ids('synthetic-a', 'movie');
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

describe('catalog list read on SQLite', () => {
    const result = runContentListScenario();

    it('returns one source newest first, equal dates newest row first, undated last', () => {
        expect(result.movies).toEqual([12, 10, 14, 15, 11, 13]);
        expect(result.series).toEqual([31, 30]);
        expect(result.otherSource).toEqual([21, 20]);
    });

    it('returns live channels by saved position, the row ID standing in for a missing one', () => {
        // 43 was placed at 7; 41 and 44 share position 41 and fall back to
        // the row ID; 42 has no position of its own.
        expect(result.live).toEqual([43, 41, 44, 42]);
    });

    it('hands movies their saved position for the provider-order sort', () => {
        expect(result.moviePositions).toEqual([
            null,
            null,
            null,
            null,
            null,
            3,
        ]);
    });

    it('starts from the categories of the source, not from every row of the type', () => {
        const categories = result.plan.findIndex((step) =>
            /^SEARCH categories\b/.test(step)
        );
        const content = result.plan.findIndex((step) =>
            /^SEARCH content\b/.test(step)
        );

        expect(categories).toBeGreaterThanOrEqual(0);
        expect(content).toBeGreaterThan(categories);
        expect(result.plan[content]).toContain('category_id=?');
        // What the same query costs without the fixed join order.
        expect(result.typeFirstPlan[0]).toMatch(
            /^SEARCH content USING INDEX idx_content_type\w* \(type=\?\)/
        );
    });

    it('keeps the order of the type-first read behind the kill switch', () => {
        expect(result.typeFirstMovies).toEqual(result.movies);
        expect(result.typeFirstLive).toEqual(result.live);
    });

    it('leaves out locked categories while the parental lock is active', () => {
        expect(result.unlockedMovies).toEqual([10, 14, 15, 13]);
    });
});
