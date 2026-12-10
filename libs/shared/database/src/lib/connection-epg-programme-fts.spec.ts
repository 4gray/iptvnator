import type Database from 'better-sqlite3';
import { __databaseConnectionTestHooks } from './connection';
import { assertEpgProgrammeFtsRemoved } from './testing/epg-programme-fts-removal-assertions';
import { openNodeSqlite } from './testing/node-sqlite-connection';

const { dropEpgProgrammeFts } = __databaseConnectionTestHooks;

/** The programme tables as releases up to 0.25 created them. */
const LEGACY_SCHEMA = [
    `CREATE TABLE epg_channels (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, source_url TEXT NOT NULL)`,
    `CREATE TABLE epg_programs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL,
        start TEXT NOT NULL, stop TEXT NOT NULL, title TEXT NOT NULL,
        description TEXT, category TEXT)`,
    `CREATE VIRTUAL TABLE epg_programs_fts USING fts5(
        title, description, category, content='epg_programs', content_rowid='id')`,
    `CREATE TRIGGER epg_programs_ai AFTER INSERT ON epg_programs BEGIN
        INSERT INTO epg_programs_fts(rowid, title, description, category)
        VALUES (new.id, new.title, new.description, new.category); END`,
    `CREATE TRIGGER epg_programs_ad AFTER DELETE ON epg_programs BEGIN
        INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
        VALUES ('delete', old.id, old.title, old.description, old.category); END`,
    `CREATE TRIGGER epg_programs_au AFTER UPDATE ON epg_programs BEGIN
        INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
        VALUES ('delete', old.id, old.title, old.description, old.category);
        INSERT INTO epg_programs_fts(rowid, title, description, category)
        VALUES (new.id, new.title, new.description, new.category); END`,
];

describe('dropEpgProgrammeFts', () => {
    let sqlite: Database.Database;

    beforeEach(() => {
        sqlite = openNodeSqlite(':memory:');
        for (const statement of LEGACY_SCHEMA) sqlite.exec(statement);
        sqlite.exec(
            `INSERT INTO epg_channels VALUES ('saved-guide', 'Saved channel', 'https://epg.invalid/a.xml')`
        );
        sqlite.exec(`INSERT INTO epg_programs (channel_id, start, stop, title)
            VALUES ('saved-guide', '2026-06-21T13:00:00Z', '2026-06-21T14:00:00Z', 'Saved programme')`);
    });

    afterEach(() => {
        sqlite.close();
        jest.restoreAllMocks();
    });

    it('removes the unread index and its triggers and keeps the programmes', () => {
        dropEpgProgrammeFts(sqlite);

        assertEpgProgrammeFtsRemoved(sqlite);
        expect(sqlite.prepare('SELECT title FROM epg_programs').all()).toEqual([
            { title: 'Saved programme' },
        ]);
    });

    it('is safe to repeat and removes a trigger left without its table', () => {
        dropEpgProgrammeFts(sqlite);
        dropEpgProgrammeFts(sqlite);
        // An interrupted older build could leave one trigger behind.
        sqlite.exec(`CREATE TRIGGER epg_programs_ai AFTER INSERT ON epg_programs BEGIN
            SELECT RAISE(ABORT, 'orphaned trigger'); END`);

        dropEpgProgrammeFts(sqlite);

        assertEpgProgrammeFtsRemoved(sqlite);
    });

    it('leaves the index for the next start when the drop fails', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        const locked = {
            prepare: () => {
                throw new Error('database is locked');
            },
        } as unknown as Database.Database;

        expect(() => dropEpgProgrammeFts(locked)).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
