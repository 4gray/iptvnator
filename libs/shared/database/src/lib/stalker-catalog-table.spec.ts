import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { closeDatabase, getDatabasePath, initDatabase } from './connection';

describe('Stalker catalog tables at startup', () => {
    let dataDir: string;
    const previousDataDir = process.env['IPTVNATOR_E2E_DATA_DIR'];

    beforeEach(() => {
        dataDir = mkdtempSync(join(tmpdir(), 'iptvnator-stalker-catalog-'));
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDir;
    });

    afterEach(() => {
        closeDatabase();
        if (previousDataDir === undefined) {
            delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        } else {
            process.env['IPTVNATOR_E2E_DATA_DIR'] = previousDataDir;
        }
        rmSync(dataDir, { recursive: true, force: true });
    });

    it('creates them once, keeps their rows on the next start and follows the playlist', async () => {
        await initDatabase();
        const path = getDatabasePath();
        closeDatabase();

        const first = new Database(path);
        first.pragma('foreign_keys = ON');
        first.exec(`
            INSERT INTO playlists (id, name, type) VALUES ('portal', 'Demo', 'stalker');
            INSERT INTO stalker_catalog_items
                (playlist_id, type, provider_id, run, payload)
                VALUES ('portal', 'vod', '7', 1, '{}');
            INSERT INTO stalker_catalog_state (playlist_id, type, status)
                VALUES ('portal', 'vod', 'running');
        `);
        expect(() =>
            first.exec(
                `INSERT INTO stalker_catalog_state (playlist_id, type, status)
                 VALUES ('portal', 'itv', 'running')`
            )
        ).toThrow(/CHECK/);
        first.close();

        // A second start must neither fail on the existing tables nor
        // touch what the crawl has stored.
        await initDatabase();
        closeDatabase();

        const second = new Database(path);
        second.pragma('foreign_keys = ON');
        expect(
            second
                .prepare(
                    'SELECT status, run, next_page FROM stalker_catalog_state'
                )
                .get()
        ).toEqual({ status: 'running', run: 1, next_page: 1 });
        second.exec(`DELETE FROM playlists WHERE id = 'portal'`);
        expect(
            second
                .prepare(
                    `SELECT (SELECT COUNT(*) FROM stalker_catalog_items) +
                        (SELECT COUNT(*) FROM stalker_catalog_state) AS n`
                )
                .get()
        ).toEqual({ n: 0 });
        second.close();
    });
    it('adds first_seen to a copy stored before it, keeping its rows as not new', async () => {
        // The table as builds before this column created it.
        await initDatabase();
        const path = getDatabasePath();
        closeDatabase();
        const old = new Database(path);
        old.exec(`
            DROP INDEX IF EXISTS stalker_catalog_items_first_seen_idx;
            DROP TABLE stalker_catalog_items;
            CREATE TABLE stalker_catalog_items (
                playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                type TEXT NOT NULL CHECK (type IN ('vod', 'series')),
                provider_id TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                category_id TEXT,
                added TEXT,
                run INTEGER NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY (playlist_id, type, provider_id)
            ) WITHOUT ROWID;
            INSERT INTO playlists (id, name, type) VALUES ('portal', 'Demo', 'stalker');
            INSERT INTO stalker_catalog_items
                (playlist_id, type, provider_id, title, run, payload)
                VALUES ('portal', 'vod', '7', 'Kept', 1, '{"id":"7"}');
        `);
        old.close();

        // Twice: the second start must not fail on the added column.
        await initDatabase();
        closeDatabase();
        await initDatabase();
        closeDatabase();

        const upgraded = new Database(path);
        const columns = (
            upgraded
                .prepare('PRAGMA table_info(stalker_catalog_items)')
                .all() as Array<{ name: string }>
        ).map((column) => column.name);
        expect(columns).toContain('first_seen');
        expect(
            upgraded
                .prepare(
                    'SELECT provider_id, title, payload, first_seen FROM stalker_catalog_items'
                )
                .get()
        ).toEqual({
            provider_id: '7',
            title: 'Kept',
            payload: '{"id":"7"}',
            first_seen: null,
        });
        expect(
            upgraded
                .prepare(
                    `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'stalker_catalog_items_first_seen_idx'`
                )
                .get()
        ).toEqual({ name: 'stalker_catalog_items_first_seen_idx' });
        upgraded.close();
    });
});
