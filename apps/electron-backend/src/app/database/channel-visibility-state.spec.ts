import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    addVisibilityRule,
    emptyChannelVisibility,
    hideSeparatorChannels,
    setChannelsHidden,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { xtreamChannelIdentity } from './channel-visibility-state';
import type { AppDatabase } from './database.types';
import { globalSearch, searchContent } from './operations/content.operations';
import { getAppPlaylistMetas } from './operations/playlist.operations';

describe('hidden live channels in SQLite reads', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        for (const statement of [
            ...hooks.createTableStatements,
            ...hooks.columnMigrationStatements,
        ]) {
            try {
                sqlite.exec(statement);
            } catch (error) {
                if (!String(error).includes('duplicate column name'))
                    throw error;
            }
        }
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
        for (const id of ['one', 'two']) {
            sqlite
                .prepare(
                    `INSERT INTO playlists (id, name, type, payload)
                     VALUES (?, ?, 'xtream', '{}')`
                )
                .run(id, id);
            const { lastInsertRowid } = sqlite
                .prepare(
                    `INSERT INTO categories (playlist_id, name, type, xtream_id)
                     VALUES (?, 'News', 'live', 7)`
                )
                .run(id);
            const insert = sqlite.prepare(
                `INSERT INTO content
                    (category_id, title, type, xtream_id, rating, added, poster_url)
                 VALUES (?, ?, 'live', ?, '', '', '')`
            );
            insert.run(lastInsertRowid, 'Orbit One', 10);
            insert.run(lastInsertRowid, 'Orbit Two UHD', 11);
        }
    });

    afterEach(() => sqlite.close());

    const save = (id: string, channelVisibility: ChannelVisibilityState) =>
        sqlite
            .prepare('UPDATE playlists SET payload = ? WHERE id = ?')
            .run(JSON.stringify({ channelVisibility }), id);

    const search = async (excludeHidden = true) =>
        (await searchContent(db, 'one', 'orbit', ['live'], excludeHidden))
            .map((row) => row.title)
            .sort();

    const hideFirst = () =>
        setChannelsHidden(
            emptyChannelVisibility(),
            [xtreamChannelIdentity(10, 'Orbit One', 7)],
            true,
            1
        );

    it('leaves them out of source search until the state changes', async () => {
        expect(await search()).toEqual(['Orbit One', 'Orbit Two UHD']);
        save('one', hideFirst());
        expect(await search()).toEqual(['Orbit Two UHD']);
        expect(await search(false)).toHaveLength(2);
        save('one', emptyChannelVisibility());
        expect(await search()).toHaveLength(2);
    });

    it('applies name rules and "only selected" by provider category', async () => {
        save(
            'one',
            addVisibilityRule(emptyChannelVisibility(), {
                id: 'r',
                pattern: 'uhd',
            })
        );
        expect(await search()).toEqual(['Orbit One']);
        save('one', { ...emptyChannelVisibility(), onlySelected: ['7'] });
        expect(await search()).toEqual([]);
    });

    it('leaves separator entries out of a source without saved decisions', async () => {
        const { id: category } = sqlite
            .prepare(
                `SELECT c.id FROM categories c WHERE c.playlist_id = 'one'`
            )
            .get() as { id: number };
        sqlite
            .prepare(
                `INSERT INTO content
                    (category_id, title, type, xtream_id, rating, added, poster_url)
                 VALUES (?, '### ORBIT ###', 'live', 12, '', '', '')`
            )
            .run(category);

        expect(await search()).toEqual(['Orbit One', 'Orbit Two UHD']);
        expect(await search(false)).toHaveLength(3);
        // A source created without a document hides them as well.
        sqlite.prepare(`UPDATE playlists SET payload = NULL`).run();
        expect(await search()).toEqual(['Orbit One', 'Orbit Two UHD']);
        save('one', hideSeparatorChannels(emptyChannelVisibility(), false));
        expect(await search()).toEqual([
            '### ORBIT ###',
            'Orbit One',
            'Orbit Two UHD',
        ]);
    });

    it('keeps each source apart in global search', async () => {
        save('two', hideFirst());
        const rows = await globalSearch(db, 'orbit', ['live'], true);
        expect(
            rows.map((row) => `${row.playlist_id}:${row.xtream_id}`).sort()
        ).toEqual(['one:10', 'one:11', 'two:11']);
    });

    it('returns the state with the playlist metadata', async () => {
        save('one', hideFirst());
        sqlite
            .prepare('UPDATE playlists SET payload = ? WHERE id = ?')
            .run(JSON.stringify({ channelVisibility: { version: 9 } }), 'two');
        const metas = await getAppPlaylistMetas(db);
        expect(
            metas.map(
                (meta) =>
                    (meta as { channelVisibility?: unknown }).channelVisibility
            )
        ).toEqual([hideFirst(), undefined]);
    });
});
