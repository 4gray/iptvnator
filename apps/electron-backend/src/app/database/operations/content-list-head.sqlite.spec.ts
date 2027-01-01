import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Runs the first-page read against real SQLite under Electron as Node, next
 * to the sort the catalog view applies to the whole list: the page has to be
 * the start of exactly that list, or the grid would reorder when the list
 * arrives.
 */
function runContentHeadScenario(): {
    head: number[];
    viewFirstPage: number[];
    wholeHead: number[];
    viewWholeList: number[];
    seriesWithoutStatus: number[];
    seriesHead: number[];
    interrupted: number[];
    otherSource: number[];
    live: number[];
    noRows: number[];
    tooManyRows: number[];
    unlocked: number[];
    typeTurnedOff: number[];
    plan: string[];
} {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { getContent, getContentHead } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content-list.ts'))});
        const { setParentalLockActive } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/parental-lock-state.ts'))});
        const { sortByMode } = await import(${JSON.stringify(moduleUrl('libs/portal/xtream/data-access/src/lib/stores/features/with-selection-content.util.ts'))});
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
            { id: 4, playlistId: 'synthetic-a', xtreamId: 203, name: 'Synthetic Hidden Films', type: 'movies', hidden: true },
            { id: 5, playlistId: 'synthetic-a', xtreamId: 301, name: 'Synthetic Shows', type: 'series' },
            { id: 6, playlistId: 'synthetic-b', xtreamId: 201, name: 'Synthetic Other Films', type: 'movies' },
        ]).run();
        // Dates as text seconds, as a catalog date in milliseconds, missing,
        // not a number and with a fraction; positions stored and not stored.
        db.insert(schema.content).values([
            { id: 10, categoryId: 2, xtreamId: 1, title: 'Synthetic Film 1', type: 'movie', added: '1700000300' },
            { id: 11, categoryId: 3, xtreamId: 2, title: 'Synthetic Film 2', type: 'movie', added: '1700000100' },
            { id: 12, categoryId: 3, xtreamId: 3, title: 'Synthetic Film 3', type: 'movie', added: '1700000300' },
            { id: 13, categoryId: 2, xtreamId: 4, title: 'Synthetic Film 4', type: 'movie', added: null },
            { id: 14, categoryId: 2, xtreamId: 5, title: 'Synthetic Film 5', type: 'movie', added: '1700000100', catalogAdded: 1700000900000 },
            { id: 15, categoryId: 2, xtreamId: 6, title: 'Synthetic Film 6', type: 'movie', added: 'soon' },
            { id: 16, categoryId: 3, xtreamId: 7, title: 'Synthetic Film 7', type: 'movie', added: '1700000300', providerOrder: 5 },
            { id: 17, categoryId: 2, xtreamId: 8, title: 'Synthetic Film 8', type: 'movie', added: '1700000300.9', providerOrder: 2048 },
            { id: 18, categoryId: 3, xtreamId: 9, title: 'Synthetic Film 9', type: 'movie', added: '1700000100', providerOrder: 11 },
            { id: 19, categoryId: 4, xtreamId: 10, title: 'Synthetic Hidden Film', type: 'movie', added: '1700009999' },
            { id: 20, categoryId: 6, xtreamId: 1, title: 'Synthetic Other Film', type: 'movie', added: '1700009999' },
            { id: 30, categoryId: 5, xtreamId: 11, title: 'Synthetic Show 1', type: 'series', added: '1700000100' },
            { id: 31, categoryId: 5, xtreamId: 12, title: 'Synthetic Show 2', type: 'series', added: '1700000200' },
            { id: 40, categoryId: 1, xtreamId: 13, title: 'Synthetic Channel', type: 'live', added: '1700000100' },
        ]).run();
        const setStatus = (source, type, value) => db.insert(schema.appState)
            .values({ key: 'xtream-import-status:' + source + ':' + type, value })
            .onConflictDoUpdate({ target: schema.appState.key, set: { value } }).run();
        const head = async (source, type, limit) => (await getContentHead(db, source, type, limit)).map((row) => row.id);
        // What the catalog view shows of the whole list with nothing chosen.
        const view = async () => sortByMode(
            (await getContent(db, 'synthetic-a', 'movie')).filter((row) => row.category_id !== 4),
            'date-desc',
            true
        ).map((row) => row.id);

        setStatus('synthetic-a', 'movie', 'completed');
        setStatus('synthetic-a', 'live', 'completed');
        setStatus('synthetic-b', 'movie', 'completed');
        const result = {
            head: await head('synthetic-a', 'movie', 4),
            viewFirstPage: (await view()).slice(0, 4),
            wholeHead: await head('synthetic-a', 'movie', 200),
            viewWholeList: await view(),
            seriesWithoutStatus: await head('synthetic-a', 'series', 4),
            otherSource: await head('synthetic-b', 'movie', 4),
            live: await head('synthetic-a', 'live', 4),
            noRows: await head('synthetic-a', 'movie', 0),
            tooManyRows: await head('synthetic-a', 'movie', 201),
        };
        setStatus('synthetic-a', 'series', 'completed');
        result.seriesHead = await head('synthetic-a', 'series', 4);
        setStatus('synthetic-a', 'series', 'in_progress');
        result.interrupted = await head('synthetic-a', 'series', 4);

        const statements = [];
        const traced = drizzle(sqlite, { schema, logger: { logQuery: (query, params) => statements.push({ query, params }) } });
        await getContentHead(traced, 'synthetic-a', 'movie', 4);
        const read = statements[statements.length - 1];
        result.plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + read.query).all(...read.params)
            .map((step) => step.detail)
            .filter((detail) => /\\b(categories|content)\\b/.test(detail));

        setParentalLockActive(true);
        sqlite.exec('UPDATE categories SET locked = 1 WHERE id = 3');
        result.unlocked = await head('synthetic-a', 'movie', 200);
        setParentalLockActive(false);
        sqlite.prepare('UPDATE playlists SET payload = ? WHERE id = ?')
            .run(JSON.stringify({ xtreamContentTypes: ['live'] }), 'synthetic-a');
        result.typeTurnedOff = await head('synthetic-a', 'movie', 4);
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

describe('catalog first page read on SQLite', () => {
    const result = runContentHeadScenario();

    it('is the start of the list the catalog view sorts for itself', () => {
        // Catalog date first, then text seconds; equal dates by the saved
        // position, the row ID standing in for a missing one.
        expect(result.head).toEqual([14, 16, 10, 12]);
        expect(result.head).toEqual(result.viewFirstPage);
        expect(result.wholeHead).toEqual(result.viewWholeList);
        expect(result.wholeHead).toHaveLength(9);
    });

    it('leaves out hidden categories and other sources', () => {
        expect(result.wholeHead).not.toContain(19);
        expect(result.wholeHead).not.toContain(20);
        expect(result.otherSource).toEqual([20]);
    });

    it('answers nothing until the import of the type has completed', () => {
        expect(result.seriesWithoutStatus).toEqual([]);
        expect(result.seriesHead).toEqual([31, 30]);
        expect(result.interrupted).toEqual([]);
    });

    it('answers nothing for live or for a page that is not one screen', () => {
        expect(result.live).toEqual([]);
        expect(result.noRows).toEqual([]);
        expect(result.tooManyRows).toEqual([]);
    });

    it('leaves out locked categories and a type the source has turned off', () => {
        expect(result.unlocked).toEqual([14, 10, 17, 13, 15]);
        expect(result.typeTurnedOff).toEqual([]);
    });

    it('starts from the categories of the source', () => {
        const categories = result.plan.findIndex((step) =>
            /^SEARCH categories\b/.test(step)
        );
        const content = result.plan.findIndex((step) =>
            /^SEARCH content\b/.test(step)
        );

        expect(categories).toBeGreaterThanOrEqual(0);
        expect(content).toBeGreaterThan(categories);
        expect(result.plan[content]).toContain('category_id=?');
    });
});
