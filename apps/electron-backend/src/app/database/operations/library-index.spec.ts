import { createRequire } from 'node:module';
import type Database from 'better-sqlite3';
import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import type {
    LibraryCard,
    LibraryCopy,
    LibraryFacets,
    LibraryFilter,
    LibraryPage,
    LibrarySort,
    LibrarySyncStatus,
} from '@iptvnator/shared/interfaces';
import { setParentalLockActive } from '../parental-lock-state';
import { libraryIndexExists } from './library-index.schema';
import { libraryOperation } from './library.operations';

type Value = null | number | bigint | string | Uint8Array;
type Row = Record<string, unknown>;
interface NodeStatement {
    get(...params: Value[]): Row | undefined;
    all(...params: Value[]): Row[];
    run(...params: Value[]): unknown;
}
interface NodeDatabase {
    readonly isTransaction: boolean;
    exec(sql: string): void;
    prepare(sql: string): NodeStatement;
    function(name: string, options: object, fn: unknown): void;
    aggregate(name: string, options: object): void;
    close(): void;
}

/**
 * The slice of better-sqlite3 the Library index uses, over Node's built-in
 * SQLite, so the same statements run inside the Jest process, which is what
 * the coverage report counts. `library-index.sqlite.spec.ts` checks the
 * behaviour in detail on better-sqlite3, the module the app ships.
 */
function openNodeSqlite(): Database.Database {
    const { DatabaseSync } = createRequire(__filename)('node:sqlite') as {
        DatabaseSync: new (path: string) => NodeDatabase;
    };
    const db = new DatabaseSync(':memory:');
    const statement = (
        sql: string,
        shape: (row: Row) => unknown = (row) => ({ ...row })
    ) => {
        const prepared = db.prepare(sql);
        return {
            get: (...params: Value[]) => {
                const row = prepared.get(...params);
                return row === undefined ? undefined : shape(row);
            },
            all: (...params: Value[]) => prepared.all(...params).map(shape),
            run: (...params: Value[]) => prepared.run(...params),
            pluck: () => statement(sql, (row) => Object.values(row)[0]),
            raw: () => statement(sql, (row) => Object.values(row)),
        };
    };
    const connection = {
        exec: (sql: string) => {
            db.exec(sql);
            return connection;
        },
        prepare: (sql: string) => statement(sql),
        pragma: (source: string) =>
            db
                .prepare(`PRAGMA ${source}`)
                .all()
                .map((row) => ({ ...row })),
        transaction: (fn: () => unknown) => () => {
            if (db.isTransaction) return fn();
            db.exec('BEGIN');
            try {
                const result = fn();
                db.exec('COMMIT');
                return result;
            } catch (error) {
                if (db.isTransaction) db.exec('ROLLBACK');
                throw error;
            }
        },
        function: (name: string, options: object, fn: unknown) =>
            db.function(name, options, fn),
        aggregate: (name: string, options: object) =>
            db.aggregate(name, options),
        close: () => db.close(),
    };
    return connection as unknown as Database.Database;
}

describe('Library index (node:sqlite)', () => {
    let sqlite: Database.Database;
    const movies: LibraryFilter = { kind: 'movie' };

    const sync = (): LibrarySyncStatus & { steps: number } => {
        let status = { done: false, cursor: 0 } as LibrarySyncStatus;
        let steps = 0;
        while (!status.done) {
            status = libraryOperation(sqlite, {
                action: 'sync',
                cursor: status.cursor,
            }) as LibrarySyncStatus;
            if (++steps > 100) throw new Error('sync does not end');
        }
        return { ...status, steps };
    };
    const page = (
        filter: LibraryFilter,
        sort: LibrarySort = 'new',
        limit = 50,
        cursor: string | null = null
    ) =>
        libraryOperation(sqlite, {
            action: 'page',
            filter,
            sort,
            limit,
            cursor,
        }) as LibraryPage;
    const titles = (filter: LibraryFilter, sort: LibrarySort = 'title') =>
        page(filter, sort).items.map((item) => `${item.title} ${item.year}`);
    const card = (title: string, year: number): LibraryCard => {
        const found = page(movies).items.find(
            (item) => item.title === title && item.year === year
        );
        if (!found) throw new Error(`no card for ${title}`);
        return found;
    };
    const film = (
        id: number,
        categoryId: number,
        title: string,
        added: number,
        genre: string | null = null,
        rating: string | null = null
    ) =>
        sqlite
            .prepare(
                `INSERT INTO content
                     (id, category_id, xtream_id, title, type, added, genre, rating)
                 VALUES (?, ?, ?, ?, 'movie', ?, ?, ?)`
            )
            .run(id, categoryId, id, title, String(added), genre, rating);

    beforeAll(() => {
        sqlite = openNodeSqlite();
        for (const statement of [
            ...hooks.createTableStatements,
            ...hooks.columnMigrationStatements,
        ]) {
            try {
                sqlite.exec(statement);
            } catch (error) {
                if (!String(error).includes('duplicate column name')) {
                    throw error;
                }
            }
        }
        sqlite.exec(`
            INSERT INTO playlists (id, name, type) VALUES
                ('synthetic-a', 'Synthetic Source A', 'xtream'),
                ('synthetic-b', 'Synthetic Source B', 'xtream'),
                ('synthetic-c', 'Synthetic Source C', 'xtream'),
                ('synthetic-m3u', 'Synthetic List', 'm3u-url');
            INSERT INTO categories (id, playlist_id, xtream_id, name, type, hidden) VALUES
                (1, 'synthetic-a', 1, 'Synthetic Films', 'movies', 0),
                (2, 'synthetic-a', 2, 'Synthetic Hidden', 'movies', 1),
                (3, 'synthetic-b', 1, 'Synthetic Films', 'movies', 0),
                (4, 'synthetic-c', 1, 'Synthetic Films', 'movies', 0),
                (5, 'synthetic-c', 2, 'Synthetic Shows', 'series', 0);
        `);
        film(
            10,
            1,
            '[EN] Synthetic Signal (2025)',
            1700000100,
            'Thriller',
            '7.1'
        );
        film(11, 1, '[DE] Synthetic Signal (2025)', 1700000900, 'Thriller');
        film(12, 1, '[EN] Synthetic Bridge (2024)', 1700000300, 'Drama');
        film(13, 1, '[EN] Synthetic Compass (2023)', 1700000200, 'Comedy');
        film(14, 2, '[EN] Synthetic Secret (2022)', 1700000950);
        film(
            20,
            3,
            '[DE] Synthetic Signal 4K (2025)',
            1700000500,
            'Thriller',
            '8.2'
        );
        film(21, 3, '[DE] Synthetic Bridge (2024)', 1700000800, 'Drama');
        film(
            22,
            3,
            '[DE] Synthetic Orbit (2025)',
            1700000700,
            'Science Fiction, Thriller'
        );
        film(30, 4, 'Synthetic Harbour (2021)', 1700000600);
        film(31, 4, '[EN] Synthetic Signal (1999)', 1700000050);
        sqlite.exec(
            `INSERT INTO content (id, category_id, xtream_id, title, type, added)
             VALUES (40, 5, 40, '[EN] Synthetic Signal (2025)', 'series', '1700000400')`
        );
    });

    afterAll(() => {
        setParentalLockActive(false);
        sqlite.close();
    });

    it('answers nothing before the first build and for an unknown request', () => {
        expect(page(movies).items).toEqual([]);
        expect(libraryOperation(sqlite, {} as never)).toBeNull();
    });

    it('builds the index in steps and finds nothing to do the second time', () => {
        const first = sync();

        expect(first.items).toBe(11);
        expect(first.ready).toBe(true);
        expect(libraryIndexExists(sqlite)).toBe(true);
        expect(sync().steps).toBe(1);
    });

    it('lists one card per title in every order', () => {
        expect(titles(movies).sort()).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Compass 2023',
            'Synthetic Harbour 2021',
            'Synthetic Orbit 2025',
            'Synthetic Signal 1999',
            'Synthetic Signal 2025',
        ]);
        expect(titles(movies, 'new')[0]).toBe('Synthetic Orbit 2025');
        expect(titles(movies, 'year').at(-1)).toBe('Synthetic Signal 1999');
        expect(titles(movies, 'rating')[0]).toBe('Synthetic Signal 2025');
        expect(titles({ kind: 'series' })).toEqual(['Synthetic Signal 2025']);
    });

    it.each(['new', 'title', 'year', 'rating'] as const)(
        'pages by %s with a cursor',
        (sort) => {
            const seen: string[] = [];
            let cursor: string | null = null;
            do {
                const part = page(movies, sort, 2, cursor);
                seen.push(...part.items.map((item) => item.key));
                cursor = part.cursor;
            } while (cursor);

            expect(new Set(seen).size).toBe(6);
            expect(seen).toHaveLength(6);
        }
    );

    it('merges the copies of a title and names what they offer', () => {
        const signal = card('Synthetic Signal', 2025);

        expect(signal.copies).toBe(3);
        expect(signal.sources).toBe(2);
        expect([...signal.languages].sort()).toEqual(['de', 'en']);
        expect(signal.quality).toBe('4K');

        const copies = libraryOperation(sqlite, {
            action: 'copies',
            key: signal.key,
            filter: movies,
        }) as LibraryCopy[];
        expect(copies.map((copy) => copy.playlistId).sort()).toEqual([
            'synthetic-a',
            'synthetic-a',
            'synthetic-b',
        ]);
    });

    it('filters by language, quality, genre, year, source and text', () => {
        expect(titles({ kind: 'movie', languages: ['de'] })).toEqual([
            'Synthetic Bridge 2024',
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
        ]);
        expect(titles({ kind: 'movie', languages: ['none'] })).toEqual([
            'Synthetic Harbour 2021',
        ]);
        expect(
            titles({ kind: 'movie', languages: ['none', 'de'] })
        ).toHaveLength(4);
        expect(titles({ kind: 'movie', quality: '4K' })).toEqual([
            'Synthetic Signal 2025',
        ]);
        expect(titles({ kind: 'movie', genre: 'thriller' })).toEqual([
            'Synthetic Orbit 2025',
            'Synthetic Signal 2025',
        ]);
        expect(titles({ kind: 'movie', yearFrom: 2025 })).toHaveLength(2);
        expect(titles({ kind: 'movie', yearTo: 2021 })).toEqual([
            'Synthetic Harbour 2021',
            'Synthetic Signal 1999',
        ]);
        expect(
            titles({ kind: 'movie', excludedPlaylistIds: ['synthetic-b'] })
        ).not.toContain('Synthetic Orbit 2025');
        expect(titles({ kind: 'movie', text: 'bridge sy' })).toEqual([
            'Synthetic Bridge 2024',
        ]);
        expect(titles({ kind: 'movie', text: 'orb' })).toEqual([
            'Synthetic Orbit 2025',
        ]);
        expect(titles({ kind: 'movie', text: 'xyzzy' })).toEqual([]);
        expect(titles({ kind: 'movie', text: '"' })).toHaveLength(6);
    });

    it('counts titles and the answers of each filter', () => {
        expect(
            libraryOperation(sqlite, {
                action: 'count',
                filter: { kind: 'movie', languages: ['de'] },
            })
        ).toBe(3);
        expect(
            libraryOperation(sqlite, {
                action: 'count',
                filter: { kind: 'series', text: 'signal' },
            })
        ).toBe(1);

        const facets = libraryOperation(sqlite, {
            action: 'facets',
            filter: movies,
        }) as LibraryFacets;
        const count = (list: LibraryFacets['languages'], key: string) =>
            list.find((facet) => facet.key === key)?.count;

        expect(facets.total).toBe(6);
        expect(facets.copies).toBe(9);
        expect(facets.notStated).toBe(1);
        expect(count(facets.languages, 'de')).toBe(3);
        expect(count(facets.genres, 'thriller')).toBe(2);
        expect(count(facets.qualities, '4K')).toBe(1);
        // The second read comes from the kept answer.
        expect(
            libraryOperation(sqlite, { action: 'facets', filter: movies })
        ).toEqual(facets);
    });

    it('leaves out hidden categories and, under the lock, locked ones', () => {
        expect(titles(movies)).not.toContain('Synthetic Secret 2022');

        sqlite.exec('UPDATE categories SET locked = 1 WHERE id = 4');
        setParentalLockActive(true);
        expect(titles(movies)).not.toContain('Synthetic Harbour 2021');
        setParentalLockActive(false);
        expect(titles(movies)).toContain('Synthetic Harbour 2021');

        const before = sync().visibility;
        sqlite.exec('UPDATE categories SET hidden = 1 WHERE id = 3');
        expect(sync().visibility).not.toBe(before);
        expect(titles({ kind: 'movie', languages: ['de'] })).toEqual([
            'Synthetic Signal 2025',
        ]);
        sqlite.exec('UPDATE categories SET hidden = 0, locked = 0');
        sqlite.exec('UPDATE categories SET hidden = 1 WHERE id = 2');
    });

    it('reads a changed source again and forgets a removed one', () => {
        sqlite.exec(
            "UPDATE content SET title = '[DE] Synthetic Lantern (2020)' WHERE id = 22"
        );
        expect(sync().steps).toBeGreaterThan(1);
        expect(titles({ kind: 'movie', languages: ['de'] })).toContain(
            'Synthetic Lantern 2020'
        );

        sqlite.exec('DELETE FROM content WHERE category_id = 3');
        sqlite.exec("DELETE FROM categories WHERE playlist_id = 'synthetic-b'");
        sqlite.exec("DELETE FROM playlists WHERE id = 'synthetic-b'");
        expect(sync().items).toBe(8);
        expect(card('Synthetic Signal', 2025).sources).toBe(1);
    });

    it('takes in a Stalker source once its saved copy is complete', () => {
        const state = (
            type: string,
            completed: string | null,
            updated: string
        ) =>
            sqlite
                .prepare(
                    `INSERT OR REPLACE INTO stalker_catalog_state
                         (playlist_id, type, status, run, next_page, completed_at, updated_at)
                     VALUES ('synthetic-s', ?, ?, 1, 1, ?, ?)`
                )
                .run(
                    type,
                    completed ? 'complete' : 'running',
                    completed,
                    updated
                );
        const saved = (
            id: string,
            title: string,
            category: string,
            payload: object
        ) =>
            sqlite
                .prepare(
                    `INSERT OR REPLACE INTO stalker_catalog_items
                         (playlist_id, type, provider_id, title, category_id, added, run, payload)
                     VALUES ('synthetic-s', 'vod', ?, ?, ?, '2023-01-01 10:00:00', 1, ?)`
                )
                .run(
                    id,
                    title,
                    category,
                    JSON.stringify({ id, name: title, ...payload })
                );
        sqlite.exec(
            `INSERT INTO playlists (id, name, type, payload)
             VALUES ('synthetic-s', 'Synthetic Portal', 'stalker', '{}')`
        );
        saved('7', 'Synthetic Compass', '5', {
            year: '2023',
            o_name: 'Kompass Synthetisch',
            genres_str: 'Comedy',
            screenshot_uri: '/art/7.jpg',
        });
        saved('8', 'Synthetic Meadow 4K', '6', { year: '2019' });
        for (let i = 0; i < 30; i++) {
            saved(
                `d${i}`,
                `Synthetic Dune ${String.fromCharCode(97 + i)}`,
                '5',
                {
                    description: 'Вымышленный фильм о дюнах',
                }
            );
        }
        state('vod', null, 't1');
        sync();
        expect(titles(movies)).not.toContain('Synthetic Meadow 2019');

        state('vod', 't2', 't2');
        const status = sync();
        expect(status.stalkerPlaylistIds).toEqual(['synthetic-s']);
        expect(titles(movies)).toContain('Synthetic Meadow 2019');

        const compass = card('Synthetic Compass', 2023);
        expect(compass.sources).toBe(2);
        const copies = libraryOperation(sqlite, {
            action: 'copies',
            key: compass.key,
            filter: movies,
        }) as LibraryCopy[];
        expect(copies.find((copy) => copy.stalker)?.stalker).toEqual({
            section: 'vod',
            providerId: '7',
            categoryId: '5',
        });
        expect(titles({ kind: 'movie', text: 'kompass' })).toEqual([
            'Synthetic Compass 2023',
        ]);
        expect(
            page({ kind: 'movie', text: 'synthetic dune a' }).items[0].languages
        ).toEqual(['ru']);

        // Too short for the title index: read from the start of either name.
        expect(titles({ kind: 'movie', text: 'ko' })).toEqual([
            'Synthetic Compass 2023',
        ]);
        expect(titles({ kind: 'movie', text: 'ko sy' })).toEqual([
            'Synthetic Compass 2023',
        ]);

        const locked: LibraryFilter = {
            kind: 'movie',
            lockedStalkerCategories: [
                { playlistId: 'synthetic-s', type: 'vod', categoryId: '6' },
            ],
        };
        expect(titles(locked)).not.toContain('Synthetic Meadow 2019');
        sqlite.exec(
            `UPDATE playlists SET payload = '{"hiddenStalkerCategories":{"vod":["6"],"series":[]}}'
             WHERE id = 'synthetic-s'`
        );
        expect(titles(movies)).not.toContain('Synthetic Meadow 2019');

        sqlite.exec(
            'DELETE FROM stalker_catalog_items; DELETE FROM stalker_catalog_state'
        );
        expect(sync().stalkerPlaylistIds).toEqual([]);
    });

    it('drops the index', () => {
        expect(libraryOperation(sqlite, { action: 'drop' })).toBe(true);
        expect(libraryIndexExists(sqlite)).toBe(false);
        expect(page(movies).items).toEqual([]);
    });
});
