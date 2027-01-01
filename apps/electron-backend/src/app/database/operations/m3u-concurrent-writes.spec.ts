import * as schema from '@iptvnator/shared/database/schema';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mutateM3uFavorites } from './m3u-favorites.operations';
import { touchM3uHistory } from './m3u-history.operations';

it.each(['favorites', 'recently_viewed'])(
    'keeps a concurrent EPG handoff from invalidating the %s snapshot',
    (field) => {
        const dir = mkdtempSync(join(tmpdir(), 'm3u-concurrent-'));
        const file = join(dir, 'catalog.db');
        const epg = new Database(file, { timeout: 0 });
        epg.pragma('journal_mode = WAL');
        epg.exec(`CREATE TABLE playlists(id TEXT PRIMARY KEY, type TEXT, favorites TEXT, recently_viewed TEXT);
            INSERT INTO playlists VALUES('list', 'm3u-url', '[]', '[]');
            CREATE TABLE app_state(key TEXT PRIMARY KEY, value TEXT)`);
        const activate = epg.prepare(
            "INSERT INTO app_state VALUES('guide', 'ready')"
        );
        let blocked = false;
        const catalog = new Database(file, {
            // Try to advance the WAL between the operation's SELECT and UPDATE.
            verbose(sql) {
                if (!/^update /i.test(String(sql))) return;
                try {
                    activate.run();
                } catch (error) {
                    expect(error).toMatchObject({ code: 'SQLITE_BUSY' });
                    blocked = true;
                }
            },
        });
        try {
            const db = drizzle(catalog, { schema });
            const url = 'https://streams.example.test/live';
            if (field === 'favorites') {
                mutateM3uFavorites(db, 'list', { kind: 'add', url });
            } else {
                touchM3uHistory(db, 'list', {
                    source: 'm3u',
                    id: url,
                    url,
                    title: 'Synthetic',
                    category_id: 'live',
                    added_at: '2026-06-20T08:00:00.000Z',
                });
            }
            expect(blocked).toBe(true);
            expect(activate.run().changes).toBe(1);
            expect(
                epg.prepare(`SELECT ${field} FROM playlists`).pluck().get()
            ).toContain(url);
        } finally {
            catalog.close();
            epg.close();
            rmSync(dir, { recursive: true, force: true });
        }
    }
);
