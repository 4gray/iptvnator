import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { StoragePartKind } from '@iptvnator/shared/interfaces';
import {
    compactDatabase,
    getDatabaseStorageUsage,
    storagePartOfTable,
} from './storage-usage.operations';

type Row = Record<string, unknown>;
interface NodeDatabase {
    exec(sql: string): void;
    prepare(sql: string): { all(): Row[]; get(): Row | undefined };
    close(): void;
}

/**
 * The slice of better-sqlite3 these operations use, over Node's built-in
 * SQLite: better-sqlite3 itself is built for Electron's ABI, and `dbstat`
 * and `VACUUM` need a real engine and a real file.
 */
function openNodeSqlite(path: string): Database.Database {
    const { DatabaseSync } = createRequire(__filename)('node:sqlite') as {
        DatabaseSync: new (path: string) => NodeDatabase;
    };
    const db = new DatabaseSync(path);
    const copy = (rows: Row[]) => rows.map((row) => ({ ...row }));
    return {
        exec: (sql: string) => db.exec(sql),
        prepare: (sql: string) => {
            const statement = db.prepare(sql);
            return {
                all: () => copy(statement.all()),
                get: () => copy([statement.get() ?? {}])[0],
            };
        },
        pragma: (source: string) => copy(db.prepare(`PRAGMA ${source}`).all()),
        close: () => db.close(),
    } as unknown as Database.Database;
}

const SCHEMA = `
    CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, payload TEXT);
    CREATE TABLE categories (id INTEGER PRIMARY KEY, playlist_id TEXT NOT NULL);
    CREATE TABLE content (id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL, title TEXT NOT NULL);
    CREATE INDEX content_category_idx ON content(category_id);
    CREATE TABLE epg_programs (id INTEGER PRIMARY KEY, source_url TEXT, title TEXT NOT NULL);
    CREATE TABLE epg_channel_mappings (id INTEGER PRIMARY KEY, channel TEXT);
    CREATE TABLE tmdb_metadata (id INTEGER PRIMARY KEY, payload TEXT);
    CREATE TABLE favorites (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
`;

describe('storage usage operations', () => {
    let directory: string;
    let filePath: string;
    let sqlite: Database.Database;

    const fill = (table: string, columns: string, row: string, rows: number) =>
        sqlite.exec(
            `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows})
             INSERT INTO ${table} (${columns}) SELECT ${row} FROM n`
        );
    const usage = () => getDatabaseStorageUsage(sqlite, filePath);
    const partOf = (kind: StoragePartKind) => {
        const found = usage().parts.find((item) => item.kind === kind);
        if (!found) throw new Error(`missing part ${kind}`);
        return found;
    };

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'storage-usage-'));
        filePath = join(directory, 'synthetic.db');
        sqlite = openNodeSqlite(filePath);
        sqlite.exec('PRAGMA journal_mode = WAL');
        sqlite.exec(SCHEMA);
        sqlite.exec(`
            INSERT INTO playlists (id, name, type, payload) VALUES
                ('synthetic-xtream-a', 'Synthetic Account A', 'xtream', NULL),
                ('synthetic-xtream-b', 'Synthetic Account B', 'xtream', NULL),
                ('synthetic-m3u', 'Synthetic Playlist', 'm3u-url', '${'x'.repeat(40_000)}'),
                ('synthetic-stalker', 'Synthetic Portal', 'stalker', '{}');
            INSERT INTO categories (id, playlist_id) VALUES
                (1, 'synthetic-xtream-a'), (2, 'synthetic-xtream-b');
        `);
        fill(
            'content',
            'category_id, title',
            "1, 'Synthetic title ' || i",
            3000
        );
        fill(
            'content',
            'category_id, title',
            "2, 'Synthetic title ' || i",
            1000
        );
        fill(
            'epg_programs',
            'source_url, title',
            "'https://epg.example.test/a.xml', 'Synthetic programme ' || i",
            2000
        );
    });

    afterEach(() => {
        sqlite.close();
        rmSync(directory, { recursive: true, force: true });
    });

    it.each([
        ['content', 'xtream'],
        ['content_title_fts_data', 'xtream'],
        ['epg_programs_fts_idx', 'epg'],
        ['epg_channel_mappings', 'personal'],
        ['tmdb_metadata', 'tmdb'],
        ['playlists', 'playlists'],
        ['playback_positions', 'personal'],
    ])('files %s under %s', (table, expected) => {
        expect(storagePartOfTable(table)).toBe(expected);
    });

    it('splits the catalog between accounts by item count', () => {
        const xtream = partOf('xtream');
        const [first, second] = xtream.items;

        expect(xtream.estimated).toBe(true);
        expect(first).toMatchObject({ id: 'synthetic-xtream-a', count: 3000 });
        expect(second).toMatchObject({ id: 'synthetic-xtream-b', count: 1000 });
        expect(first.bytes / second.bytes).toBeGreaterThan(2.5);
        expect(first.bytes + second.bytes).toBeLessThanOrEqual(xtream.bytes);
        // Indexes count toward their table.
        expect(xtream.bytes).toBeGreaterThan(4000 * 20);
    });

    it('measures playlists by payload and keeps portals small', () => {
        const m3u = partOf('m3u');
        const stalker = partOf('stalker');

        expect(m3u.items).toEqual([
            expect.objectContaining({
                id: 'synthetic-m3u',
                label: 'Synthetic Playlist',
            }),
        ]);
        expect(m3u.bytes).toBeGreaterThan(30_000);
        expect(stalker.bytes).toBeLessThan(m3u.bytes / 20);
    });

    it('counts documents moved to playlist_payloads as M3U, not personal data', () => {
        const before = getDatabaseStorageUsage(sqlite, filePath).parts;
        const sizeOf = (parts: typeof before, kind: string) =>
            parts.find((part) => part.kind === kind)?.bytes ?? 0;
        sqlite.exec(`
            CREATE TABLE playlist_payloads (
                playlist_id TEXT PRIMARY KEY REFERENCES playlists (id),
                payload TEXT NOT NULL
            );
            INSERT INTO playlists (id, name, type, payload) VALUES
                ('synthetic-m3u-moved', 'Synthetic Moved Playlist', 'm3u-file', NULL);
            INSERT INTO playlist_payloads (playlist_id, payload) VALUES
                ('synthetic-m3u-moved', '${'y'.repeat(400_000)}');
        `);

        const after = getDatabaseStorageUsage(sqlite, filePath).parts;
        const m3u = after.find((part) => part.kind === 'm3u');

        expect(sizeOf(after, 'm3u') - sizeOf(before, 'm3u')).toBeGreaterThan(
            350_000
        );
        expect(
            sizeOf(after, 'personal') - sizeOf(before, 'personal')
        ).toBeLessThan(50_000);
        expect(m3u?.items[0]).toEqual(
            expect.objectContaining({ id: 'synthetic-m3u-moved' })
        );
    });

    it('lists guide data per source', () => {
        const epg = partOf('epg');

        expect(epg.estimated).toBe(false);
        expect(epg.items).toEqual([
            {
                id: 'https://epg.example.test/a.xml',
                label: 'https://epg.example.test/a.xml',
                bytes: epg.bytes,
                count: 2000,
            },
        ]);
    });

    it('accounts for every byte of the file', () => {
        sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        const result = usage();
        const measured = result.parts.reduce(
            (sum, item) => sum + item.bytes,
            0
        );

        expect(result.fileBytes).toBe(statSync(filePath).size);
        // Only the split's rounding is left out.
        expect(Math.abs(result.fileBytes - measured)).toBeLessThan(40_000);
    });

    it('reports deleted rows as free space and returns it on compaction', () => {
        sqlite.exec('DELETE FROM content; DELETE FROM epg_programs;');
        sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        const free = partOf('db-free').bytes;
        expect(free).toBeGreaterThan(50_000);

        const result = compactDatabase(sqlite, filePath);

        expect(result.status).toBe('compacted');
        expect(result.beforeBytes - result.afterBytes).toBeGreaterThan(
            free * 0.9
        );
        expect(partOf('db-free').bytes).toBeLessThan(40_000);
        expect(
            sqlite.prepare('SELECT COUNT(*) AS count FROM playlists').get()
        ).toEqual({ count: 4 });
    });

    it('reports a busy database instead of failing', () => {
        const blocked = {
            ...sqlite,
            pragma: (source: string) => sqlite.pragma(source),
            exec: () => {
                throw Object.assign(new Error('database is locked'), {
                    code: 'SQLITE_BUSY',
                });
            },
        } as unknown as Database.Database;

        expect(compactDatabase(blocked, filePath)).toMatchObject({
            status: 'busy',
        });
        expect(process.env['SQLITE_TMPDIR']).toBeUndefined();
    });
});
