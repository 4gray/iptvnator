import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Builds the Library index over three synthetic Xtream sources in real
 * SQLite, under Electron as Node, and reads it the way the Library page does.
 */
interface Scenario {
    steps: number;
    items: number;
    newest: string[];
    byTitle: string[];
    paged: string[];
    signal: {
        languages: string[];
        copies: number;
        sources: number;
        quality: string | null;
    };
    german: string[];
    notStated: string[];
    thriller: string[];
    uhd: string[];
    search: Record<string, string[]>;
    searchCopies: number;
    searchCount: number;
    count: number;
    facets: {
        total: number;
        copies: number;
        languages: Record<string, number>;
        notStated: number;
        genres: Record<string, number>;
    };
    copies: { playlistId: string; language: string | null; rawTitle: string }[];
    withoutSourceB: string[];
    locked: string[];
    afterHide: string[];
    countAfterHide: number;
    afterRelabel: string[];
    unionGenres: Record<string, number>;
    afterRename: string[];
    afterOpening: { steps: number; titles: string[]; copies: number };
    afterRemoval: { items: number; titles: string[] };
    stalker: {
        unfinished: string[];
        ids: string[];
        movies: string[];
        series: string[];
        search: Record<string, string[]>;
        card: Record<string, unknown>;
        copy: Record<string, unknown>;
        without: string[];
        locked: string[];
        lockedFacets: number;
        hidden: string[];
        whileFilling: number;
        afterRefresh: string[];
        languages: Record<string, string[]>;
        cleared: { ids: string[]; titles: string[]; categories: number };
    };
    plan: string[];
    dropped: boolean;
}

function runScenario(): Scenario {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { libraryOperation } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/library.operations.ts'))});
        const { libraryIndexExists } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/library-index.schema.ts'))});
        const { setParentalLockActive } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/parental-lock-state.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        sqlite.pragma('foreign_keys = ON');
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
            { id: 'synthetic-c', name: 'Synthetic Source C', type: 'xtream' },
            { id: 'synthetic-m3u', name: 'Synthetic List', type: 'm3u-url' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 1, name: 'Synthetic Films', type: 'movies' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 2, name: 'Synthetic Hidden', type: 'movies', hidden: true },
            { id: 3, playlistId: 'synthetic-b', xtreamId: 1, name: 'Synthetic Films', type: 'movies' },
            { id: 4, playlistId: 'synthetic-c', xtreamId: 1, name: 'Synthetic Films', type: 'movies' },
            { id: 5, playlistId: 'synthetic-c', xtreamId: 2, name: 'Synthetic Shows', type: 'series' },
            { id: 6, playlistId: 'synthetic-c', xtreamId: 3, name: 'Synthetic Late Night', type: 'movies' },
        ]).run();
        const film = (id, categoryId, title, added, extra = {}) => ({ id, categoryId, xtreamId: id, title, type: 'movie', added: String(added), ...extra });
        db.insert(schema.content).values([
            film(10, 1, '[EN] Synthetic Signal (2025)', 1700000100, { genre: 'Thriller', rating: '7.1' }),
            film(11, 1, '[DE] Synthetic Signal (2025)', 1700000900, { genre: 'Thriller' }),
            film(12, 1, '[EN] Synthetic Bridge (2024)', 1700000300, { genre: 'Drama', posterUrl: 'https://img.example/bridge.jpg' }),
            film(13, 1, '[EN] Synthetic Compass (2023)', 1700000200, { genre: 'Comedy' }),
            film(14, 2, '[EN] Synthetic Secret (2022)', 1700000950),
            film(20, 3, '[DE] Synthetic Signal 4K (2025)', 1700000500, { genre: 'Thriller', rating: '8.2' }),
            film(21, 3, '[DE] Synthetic Bridge (2024)', 1700000800, { genre: 'Drama' }),
            film(22, 3, '[DE] Synthetic Orbit (2025)', 1700000700, { genre: 'Science Fiction, Thriller' }),
            film(30, 4, 'Synthetic Harbour (2021)', 1700000600),
            film(31, 4, '[EN] Synthetic Signal (1999)', 1700000050),
            film(32, 6, '[EN] Synthetic Orbit (2025)', 1700000990),
            { id: 40, categoryId: 5, xtreamId: 40, title: '[EN] Synthetic Signal (2025)', type: 'series', added: '1700000400' },
        ]).run();

        const sync = () => {
            let status = { done: false, cursor: 0 }; let steps = 0;
            while (!status.done) { status = libraryOperation(sqlite, { action: 'sync', cursor: status.cursor }); if (++steps > 100) throw new Error('sync does not end'); }
            return { steps, items: status.items };
        };
        const movies = { kind: 'movie' };
        const titles = (filter, sort = 'new', limit = 50, cursor) => {
            const page = libraryOperation(sqlite, { action: 'page', filter, sort, limit, cursor });
            return { titles: page.items.map((item) => item.title + ' ' + item.year), cursor: page.cursor, items: page.items };
        };
        const first = sync();
        const result = { steps: first.steps, items: first.items };
        const newest = titles(movies);
        result.newest = newest.titles;
        result.byTitle = titles(movies, 'title').titles;
        const paged = []; let cursor = null;
        do { const page = titles(movies, 'new', 2, cursor); paged.push(...page.titles); cursor = page.cursor; } while (cursor);
        result.paged = paged;
        const signal = newest.items.find((item) => item.title === 'Synthetic Signal' && item.year === 2025);
        result.signal = { languages: signal.languages, copies: signal.copies, sources: signal.sources, quality: signal.quality };
        result.german = titles({ kind: 'movie', languages: ['de'] }).titles;
        result.notStated = titles({ kind: 'movie', languages: ['none'] }).titles;
        result.thriller = titles({ kind: 'movie', genre: 'thriller' }).titles;
        result.uhd = titles({ kind: 'movie', quality: '4K' }).titles;
        result.search = Object.fromEntries(['signal', 'SIGNÁL synth', 'bridge sy', 'sy', 'orb', 'xyzzy', '"', 'or b'].map((text) => [text, titles({ kind: 'movie', text }, 'title').titles]));
        result.searchCopies = titles({ kind: 'movie', text: 'signal 4k' }).items[0].copies;
        result.searchCount = libraryOperation(sqlite, { action: 'count', filter: { kind: 'series', text: 'signal' } });
        result.count = libraryOperation(sqlite, { action: 'count', filter: { kind: 'movie', languages: ['de'] } });
        const facets = libraryOperation(sqlite, { action: 'facets', filter: movies });
        result.facets = { total: facets.total, copies: facets.copies, notStated: facets.notStated,
            languages: Object.fromEntries(facets.languages.map((f) => [f.key, f.count])),
            genres: Object.fromEntries(facets.genres.map((f) => [f.key, f.count])) };
        result.copies = libraryOperation(sqlite, { action: 'copies', key: signal.key, filter: movies })
            .map((copy) => ({ playlistId: copy.playlistId, language: copy.language, rawTitle: copy.rawTitle }));
        result.withoutSourceB = titles({ kind: 'movie', excludedPlaylistIds: ['synthetic-b'] }).titles;

        const read = sqlite.prepare("EXPLAIN QUERY PLAN SELECT count(DISTINCT i.key) FROM library_items i INDEXED BY ix_library_new WHERE i.kind = 0 AND i.lang IN ('de') AND (i.genres & 8) != 0").all();
        result.plan = read.map((step) => step.detail);

        setParentalLockActive(true);
        sqlite.exec('UPDATE categories SET locked = 1 WHERE id = 4');
        result.locked = titles(movies).titles;
        setParentalLockActive(false);

        // A category hidden after its titles were listed and kept.
        const germanByTitle = { kind: 'movie', languages: ['de'] };
        titles(germanByTitle, 'title');
        sqlite.exec('UPDATE categories SET hidden = 1 WHERE id = 3');
        result.afterHide = titles(germanByTitle, 'title').titles;
        result.countAfterHide = libraryOperation(sqlite, { action: 'count', filter: germanByTitle });
        sqlite.exec('UPDATE categories SET hidden = 0 WHERE id = 3');

        // Opening a title's page stores the year it learned, for that copy only.
        sqlite.exec("UPDATE content SET title = '[EN] Synthetic Harbour' WHERE id = 30");
        sqlite.exec("UPDATE content SET title = '[DE] Synthetic Harbour' WHERE id = 22");
        sync();
        sqlite.exec('UPDATE content SET release_year = 2021 WHERE id = 30');
        const opened = sync();
        // Another change makes the source be read again, now with that year.
        sqlite.exec("UPDATE content SET rating = '6.0' WHERE id = 30");
        sync();
        const harbours = titles({ kind: 'movie', text: 'harbour' });
        result.afterOpening = { steps: opened.steps, titles: harbours.titles, copies: harbours.items[0].copies };
        sqlite.exec("UPDATE content SET title = 'Synthetic Harbour (2021)', release_year = NULL, rating = NULL WHERE id = 30");
        sqlite.exec("UPDATE content SET title = '[DE] Synthetic Orbit (2025)' WHERE id = 22");
        sync();

        // Edits that keep every length: another tag, another genre.
        sqlite.exec("UPDATE content SET title = '[DE] Synthetic Compass (2023)' WHERE id = 13");
        sqlite.exec("UPDATE content SET genre = 'Crime' WHERE id = 21");
        sync();
        result.afterRelabel = titles(germanByTitle, 'title').titles;
        const union = libraryOperation(sqlite, { action: 'facets', filter: movies });
        result.unionGenres = Object.fromEntries(union.genres.map((f) => [f.key, f.count]));
        sqlite.exec("UPDATE content SET title = '[EN] Synthetic Compass (2023)' WHERE id = 13");
        sync();

        sqlite.exec("UPDATE content SET title = '[DE] Synthetic Lantern (2020)' WHERE id = 22");
        sync();
        result.afterRename = titles({ kind: 'movie', languages: ['de'] }, 'title').titles;

        sqlite.exec("DELETE FROM playlists WHERE id = 'synthetic-b'");
        const again = sync();
        result.afterRemoval = { items: again.items, titles: titles(movies, 'title').titles };

        // A Stalker source, first with a copy whose first pass still runs.
        db.insert(schema.playlists).values([{ id: 'synthetic-s', name: 'Synthetic Portal', type: 'stalker', payload: '{}' }]).run();
        const state = (type, status, completed, updated) => sqlite.prepare("INSERT OR REPLACE INTO stalker_catalog_state (playlist_id, type, status, run, next_page, completed_at, updated_at) VALUES ('synthetic-s', ?, ?, 1, 1, ?, ?)").run(type, status, completed, updated);
        const saved = (type, id, title, category, payload = {}) => sqlite.prepare("INSERT OR REPLACE INTO stalker_catalog_items (playlist_id, type, provider_id, title, category_id, added, run, payload) VALUES ('synthetic-s', ?, ?, ?, ?, '2023-01-01 10:00:00', 1, ?)").run(type, id, title, category, JSON.stringify({ id, name: title, ...payload }));
        saved('vod', '7', 'Synthetic Compass', '5', { year: '2023', o_name: 'Kompass Synthetisch', genres_str: 'Comedy', rating_imdb: '6.4', screenshot_uri: '/art/7.jpg' });
        saved('vod', '8', 'Synthetic Meadow 4K', '6', { year: '2019' });
        saved('vod', '9', 'Synthetic Valley', '5', { year: '2018', is_series: '1' });
        saved('series', '7', 'Synthetic Unfinished', '1');
        state('vod', 'running', null, 't1');
        sync();
        const stalker = { unfinished: titles(movies, 'title').titles };
        state('vod', 'complete', 't2', 't2');
        state('series', 'running', null, 't2');
        sync();
        stalker.ids = libraryOperation(sqlite, { action: 'sync', cursor: 99 }).stalkerPlaylistIds;
        const all = titles(movies, 'title');
        stalker.movies = all.titles;
        stalker.series = titles({ kind: 'series' }, 'title').titles;
        stalker.search = Object.fromEntries(['compass', 'kompass', 'meadow 4k', 'meadow xx'].map((text) => [text, titles({ kind: 'movie', text }, 'title').titles]));
        const compass = all.items.find((item) => item.title === 'Synthetic Compass');
        stalker.card = { copies: compass.copies, sources: compass.sources, posterUrl: compass.posterUrl, posterPlaylistId: compass.posterPlaylistId };
        stalker.copy = libraryOperation(sqlite, { action: 'copies', key: compass.key, filter: movies }).find((copy) => copy.stalker);
        stalker.without = titles({ kind: 'movie', excludedPlaylistIds: ['synthetic-s'] }, 'title').titles;
        const lockedFilter = { kind: 'movie', lockedStalkerCategories: [{ playlistId: 'synthetic-s', type: 'vod', categoryId: '6' }] };
        stalker.locked = titles(lockedFilter, 'title').titles;
        stalker.lockedFacets = libraryOperation(sqlite, { action: 'facets', filter: movies }).total - libraryOperation(sqlite, { action: 'facets', filter: lockedFilter }).total;
        sqlite.exec("UPDATE playlists SET payload = '{\\"hiddenStalkerCategories\\":{\\"vod\\":[\\"6\\"],\\"series\\":[]}}' WHERE id = 'synthetic-s'");
        stalker.hidden = titles(movies, 'title').titles;
        sqlite.exec("UPDATE playlists SET payload = '{}' WHERE id = 'synthetic-s'");
        saved('vod', '10', 'Synthetic Glacier', '5', { year: '2017' });
        state('vod', 'running', 't2', 't3');
        stalker.whileFilling = sync().steps;
        state('vod', 'complete', 't4', 't4');
        sync();
        stalker.afterRefresh = titles(movies, 'title').titles;
        // The language of a portal, by what its descriptions are written in.
        const languagesFor = (name, describe) => {
            for (let i = 0; i < 40; i++) saved('vod', 'd' + i, 'Synthetic Dune ' + 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN'[i], '5', { description: describe(i) });
            saved('vod', 'tagged', '[DE] Synthetic Tagged', '5', { description: describe(0) });
            state('vod', 'complete', name, name);
            sync();
            return ['synthetic dune a', 'synthetic tagged'].map((text) => titles({ kind: 'movie', text, excludedPlaylistIds: ['synthetic-c'] }).items[0].languages.join());
        };
        const russian = 'Вымышленный фильм о дюнах';
        const ukrainian = 'Вигаданий фільм про дюни';
        stalker.languages = {
            russian: languagesFor('r', (i) => i % 20 ? russian : 'A fictional film'),
            ukrainian: languagesFor('u', () => ukrainian),
            mixed: languagesFor('m', (i) => i % 4 ? russian : ukrainian),
            belarusian: languagesFor('b', () => 'Выдуманы фільм пра дзюны, ў якім'),
            latin: languagesFor('l', () => 'A fictional film'),
            few: languagesFor('f', (i) => i < 5 ? russian : ''),
        };
        sqlite.exec('DELETE FROM stalker_catalog_items; DELETE FROM stalker_catalog_state');
        sync();
        stalker.cleared = { ids: libraryOperation(sqlite, { action: 'sync', cursor: 99 }).stalkerPlaylistIds, titles: titles(movies, 'title').titles, categories: sqlite.prepare('SELECT count(*) FROM library_categories').pluck().get() };
        result.stalker = stalker;

        libraryOperation(sqlite, { action: 'drop' });
        result.dropped = !libraryIndexExists(sqlite) && titles(movies).titles.length === 0;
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

describe('Library index on real SQLite', () => {
    let scenario: Scenario;
    beforeAll(() => {
        scenario = runScenario();
    }, 120_000);

    it('indexes movies and series of every Xtream source', () => {
        expect(scenario.items).toBe(12);
    });

    it('shows one card per title, placed by its oldest copy', () => {
        expect(scenario.newest).toEqual([
            'Synthetic Orbit 2025',
            'Synthetic Harbour 2021',
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Signal 2025',
            'Synthetic Signal 1999',
        ]);
        expect(scenario.paged).toEqual(scenario.newest);
    });

    it('sorts by title', () => {
        expect(scenario.byTitle).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Harbour 2021',
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
            'Synthetic Signal 1999',
        ]);
    });

    it('sums the copies of a title up on its card', () => {
        expect(scenario.signal).toEqual({
            languages: ['de', 'en'],
            copies: 3,
            sources: 2,
            quality: '4K',
        });
        expect(scenario.copies).toHaveLength(3);
        expect(scenario.copies[0]).toEqual({
            playlistId: 'synthetic-b',
            language: 'de',
            rawTitle: '[DE] Synthetic Signal 4K (2025)',
        });
    });

    it('filters by language, genre and quality', () => {
        expect(scenario.german).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
        ]);
        expect(scenario.count).toBe(3);
        expect(scenario.notStated).toEqual(['Synthetic Harbour 2021']);
        expect(scenario.thriller).toEqual([
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
        ]);
        expect(scenario.uhd).toEqual(['Synthetic Signal 2025']);
    });

    it('searches the titles of every source', () => {
        const signal = ['Synthetic Signal 1999', 'Synthetic Signal 2025'];
        const { search } = scenario;
        expect([...search['signal']].sort()).toEqual(signal);
        expect([...search['SIGNÁL synth']].sort()).toEqual(signal);
        expect(search['bridge sy']).toEqual(['Synthetic Bridge 2024']);
        expect(search['orb']).toEqual(['Synthetic Orbit 2025']);
        // Shorter than the index holds: the start of the title.
        expect(search['sy']).toHaveLength(6);
        expect(search['or b']).toEqual([]);
        expect(search['xyzzy']).toEqual([]);
        // Nothing to search for: no filter.
        expect(search['"']).toHaveLength(6);
        expect(scenario.searchCount).toBe(1);
    });

    it('keeps every copy of a title one copy was found by', () => {
        expect(scenario.searchCopies).toBe(3);
    });

    it('counts titles per language and genre and leaves hidden categories out', () => {
        expect(scenario.facets).toEqual({
            total: 6,
            copies: 10,
            notStated: 1,
            languages: { en: 5, de: 3 },
            genres: { thriller: 2, drama: 1, comedy: 1, science_fiction: 1 },
        });
        expect(scenario.newest).not.toContain('Synthetic Secret 2022');
    });

    it('leaves a source out on request', () => {
        expect(scenario.withoutSourceB).toEqual([
            'Synthetic Orbit 2025',
            'Synthetic Harbour 2021',
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Signal 2025',
            'Synthetic Signal 1999',
        ]);
    });

    it('answers a filter count from the covering index', () => {
        expect(scenario.plan.join(' ')).toContain(
            'COVERING INDEX ix_library_new'
        );
    });

    it('withholds locked categories while the parental lock is on', () => {
        expect(scenario.locked).toEqual([
            'Synthetic Orbit 2025',
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Signal 2025',
        ]);
    });

    it('stops showing a category hidden after its list was kept', () => {
        expect(scenario.afterHide).toEqual(['Synthetic Signal 2025']);
        expect(scenario.countAfterHide).toBe(1);
    });

    it('notices an edit that keeps every length', () => {
        expect(scenario.afterRelabel).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
        ]);
    });

    it('counts a title under every genre one of its copies names', () => {
        expect(scenario.unionGenres['drama']).toBe(1);
        expect(scenario.unionGenres['crime']).toBe(1);
    });

    it('reads a source again after its catalog changed', () => {
        expect(scenario.afterRename).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Lantern 2020',
            'Synthetic Signal 2025',
        ]);
    });

    it('keeps one card for a title one copy of which was opened', () => {
        expect(scenario.afterOpening).toEqual({
            steps: 1,
            titles: ['Synthetic Harbour 2021'],
            copies: 2,
        });
    });

    it('forgets a removed source', () => {
        expect(scenario.afterRemoval.items).toBe(9);
        expect(scenario.afterRemoval.titles).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Harbour 2021',
            'Synthetic Orbit 2025',
            // Equal titles follow the order their sources were last read in.
            'Synthetic Signal 1999',
            'Synthetic Signal 2025',
        ]);
    });

    it('takes a Stalker source in once its copy is finished', () => {
        const { stalker } = scenario;
        const xtream = scenario.afterRemoval.titles;
        expect(stalker.unfinished).toEqual(xtream);
        expect(stalker.ids).toEqual(['synthetic-s']);
        expect([...stalker.movies].sort()).toEqual(
            [...xtream, 'Synthetic Meadow 2019'].sort()
        );
        // A show listed among the movies; the unfinished section stays out.
        expect(stalker.series).toEqual([
            'Synthetic Signal 2025',
            'Synthetic Valley 2018',
        ]);
        expect(stalker.without).toEqual(xtream);
    });

    it('joins a Stalker copy with the Xtream copy of its title', () => {
        expect(scenario.stalker.card).toEqual({
            copies: 2,
            sources: 2,
            posterUrl: '/art/7.jpg',
            posterPlaylistId: 'synthetic-s',
        });
        expect(scenario.stalker.copy).toMatchObject({
            playlistId: 'synthetic-s',
            playlistName: 'Synthetic Portal',
            rawTitle: 'Synthetic Compass',
            stalker: { section: 'vod', providerId: '7', categoryId: '5' },
        });
    });

    it('searches both names of a Stalker title', () => {
        expect(scenario.stalker.search).toEqual({
            compass: ['Synthetic Compass 2023'],
            kompass: ['Synthetic Compass 2023'],
            'meadow 4k': ['Synthetic Meadow 2019'],
            'meadow xx': [],
        });
    });

    it('leaves out locked and hidden Stalker categories', () => {
        const { stalker } = scenario;
        expect(stalker.locked).not.toContain('Synthetic Meadow 2019');
        expect(stalker.locked).toHaveLength(stalker.movies.length - 1);
        expect(stalker.lockedFacets).toBe(1);
        expect(stalker.hidden).toEqual(stalker.locked);
    });

    it('takes the language of a portal from its descriptions', () => {
        // The first title names none, the second one says German itself.
        expect(scenario.stalker.languages).toEqual({
            russian: ['ru', 'de'],
            ukrainian: ['uk', 'de'],
            mixed: ['', 'de'],
            belarusian: ['', 'de'],
            latin: ['', 'de'],
            few: ['', 'de'],
        });
    });

    it('reads a Stalker copy again after a refresh, not during one', () => {
        const { stalker } = scenario;
        expect(stalker.whileFilling).toBe(1);
        expect(stalker.afterRefresh).toContain('Synthetic Glacier 2017');
        expect(stalker.cleared).toEqual({
            ids: [],
            titles: scenario.afterRemoval.titles,
            categories: 0,
        });
    });

    it('drops the index on request', () => {
        expect(scenario.dropped).toBe(true);
    });
});
