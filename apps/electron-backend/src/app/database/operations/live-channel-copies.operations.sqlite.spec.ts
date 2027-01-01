import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { setParentalLockActive } from '../parental-lock-state';
import { findLiveChannelCopies } from './live-channel-copies.operations';

describe('Copies of a live channel in other Xtream sources', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;
    let nextContentId = 1;

    const channel = (
        categoryId: number,
        xtreamId: number,
        title: string,
        guideId: string | null = null,
        type = 'live'
    ) => {
        const id = nextContentId++;
        sqlite
            .prepare(
                'INSERT INTO content (id, category_id, title, xtream_id, type, epg_channel_id) VALUES (?, ?, ?, ?, ?, ?)'
            )
            .run(id, categoryId, title, xtreamId, type, guideId);
        sqlite
            .prepare(
                'INSERT INTO content_title_fts (rowid, title) VALUES (?, ?)'
            )
            .run(id, title);
    };

    const copies = async (playlistId = 'harbor', xtreamId = 1) =>
        (await findLiveChannelCopies(db, { playlistId, xtreamId })).map(
            (copy) =>
                `${copy.playlistId}:${copy.xtreamId}:${copy.match}` +
                `:${copy.quality ?? '-'}${copy.sameServer ? ':same' : ''}`
        );

    beforeEach(() => {
        nextContentId = 1;
        sqlite = new Database(':memory:');
        sqlite.exec(`
            CREATE TABLE playlists (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
                serverUrl TEXT
            );
            CREATE TABLE categories (
                id INTEGER PRIMARY KEY, playlist_id TEXT NOT NULL,
                name TEXT NOT NULL, type TEXT NOT NULL, xtream_id INTEGER,
                hidden INTEGER NOT NULL DEFAULT 0,
                locked INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE content (
                id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL,
                title TEXT NOT NULL, xtream_id INTEGER NOT NULL,
                type TEXT NOT NULL, epg_channel_id TEXT
            );
            CREATE VIRTUAL TABLE content_title_fts USING fts5(
                title, tokenize='trigram remove_diacritics 1'
            );
            INSERT INTO playlists (id, name, type, serverUrl) VALUES
                ('harbor', 'Harbor TV', 'xtream', 'http://harbor.example:8080'),
                ('harbor2', 'Harbor TV 2', 'xtream', 'http://harbor.example:8080/'),
                ('north', 'Northline', 'xtream', 'http://northline.test'),
                ('portal', 'Pier Portal', 'stalker', NULL);
            INSERT INTO categories (id, playlist_id, name, type, hidden, locked) VALUES
                (1, 'harbor', 'Sports', 'live', 0, 0),
                (2, 'harbor2', 'Sports', 'live', 0, 0),
                (3, 'north', 'Sport', 'live', 0, 0),
                (4, 'north', 'Hidden', 'live', 1, 0),
                (5, 'north', 'Adults', 'live', 0, 1),
                (6, 'portal', 'Sports', 'live', 0, 0),
                (7, 'north', 'Movies', 'movie', 0, 0);
        `);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
        setParentalLockActive(false);
    });

    afterEach(() => {
        setParentalLockActive(false);
        sqlite.close();
    });

    it('finds the channel by its name without the quality label', async () => {
        channel(1, 1, 'Fieldside Sports FHD');
        channel(3, 30, 'Fieldside Sports HD');
        channel(3, 31, 'Fieldside Sports 2 HD');
        channel(3, 32, 'Fieldside Sports Extra');

        expect(await copies()).toEqual(['north:30:reliable:HD']);
    });

    it('takes the guide id over a different name', async () => {
        channel(1, 1, 'Fieldside Sports', 'fieldside.example');
        channel(3, 30, 'FS One', 'Fieldside.example'.toLowerCase());
        channel(3, 31, 'Other Channel', 'other.example');

        expect(await copies()).toEqual(['north:30:reliable:-']);
    });

    it('calls a name with another language mark similar', async () => {
        channel(1, 1, 'DE: Fieldside Sports');
        channel(3, 30, 'DE: Fieldside Sports HD');
        channel(3, 31, 'FR: Fieldside Sports');

        expect(await copies()).toEqual([
            'north:30:reliable:HD',
            'north:31:similar:-',
        ]);
    });

    it('puts a second login at the same server last', async () => {
        channel(1, 1, 'Fieldside Sports');
        channel(1, 2, 'Fieldside Sports 4K');
        channel(2, 20, 'Fieldside Sports');
        channel(3, 30, 'Fieldside Sports SD');

        expect(await copies()).toEqual([
            'north:30:reliable:SD',
            'harbor:2:reliable:4K:same',
            'harbor2:20:reliable:-:same',
        ]);
    });

    it('leaves out hidden and locked categories, other types and portals', async () => {
        channel(1, 1, 'Fieldside Sports');
        channel(4, 40, 'Fieldside Sports');
        channel(5, 50, 'Fieldside Sports');
        channel(6, 60, 'Fieldside Sports');
        channel(7, 70, 'Fieldside Sports', null, 'movie');

        setParentalLockActive(true);
        expect(await copies()).toEqual([]);
        setParentalLockActive(false);
        expect(await copies()).toEqual(['north:50:reliable:-']);
    });

    it('finds a two-letter name the index cannot search', async () => {
        channel(1, 1, 'M6 HD');
        channel(3, 30, 'M6');
        channel(3, 31, 'M6 Music');

        expect(await copies()).toEqual(['north:30:reliable:-']);
    });

    it('answers nothing for a channel that is not stored', async () => {
        expect(await copies('harbor', 999)).toEqual([]);
    });
});
