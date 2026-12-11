import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import { getGlobalRecentlyAdded } from './content.operations';

describe('Xtream desktop Recently Added with mixed-width epochs', () => {
    let sqlite: Database.Database;

    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1));
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        sqlite.exec(`
            INSERT INTO playlists (id, name, type)
            VALUES ('synthetic', 'Synthetic Source', 'xtream');
            INSERT INTO categories (id, playlist_id, xtream_id, name, type)
            VALUES (1, 'synthetic', 101, 'Synthetic Movies', 'movies'),
                   (2, 'synthetic', 102, 'Synthetic Shows', 'series');
        `);
        const insert = sqlite.prepare(`
            INSERT INTO content (category_id, xtream_id, title, type, added)
            VALUES (?, ?, ?, ?, ?)
        `);
        const timestamps = [
            ['Modern', '1700000000'],
            ['Older', '946684800'],
            ['Oldest', '172000000'],
            ['Missing', ''],
            ['Zero', '0'],
            ['Malformed', '1717000000xyz'],
            ['Future', '2000000000'],
        ];
        for (const [index, [title, added]] of timestamps.entries()) {
            insert.run(1, index + 1, title, 'movie', added);
            insert.run(2, index + 1, title, 'series', added);
        }
    });

    afterEach(() => {
        sqlite.close();
        jest.restoreAllMocks();
    });

    it.each(['vod', 'series'] as const)(
        'orders %s by numeric epoch before limiting, with invalid dates excluded',
        async (kind) => {
            const db = drizzle(sqlite, { schema });
            const limited = await getGlobalRecentlyAdded(db, kind, 1, 'xtream');
            const items = await getGlobalRecentlyAdded(db, kind, 10, 'xtream');

            expect(limited.map(({ title }) => title)).toEqual(['Modern']);
            expect(items.map(({ title }) => title)).toEqual([
                'Modern',
                'Older',
                'Oldest',
            ]);
        }
    );
});
