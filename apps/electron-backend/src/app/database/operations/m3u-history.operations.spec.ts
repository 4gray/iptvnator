import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { touchM3uHistory } from './m3u-history.operations';

describe('touchM3uHistory', () => {
    const now = '2026-06-21T12:00:00.000Z';
    const a = 'https://streams.example.test/a';
    const b = 'https://streams.example.test/b';
    const item = (url: string) => ({
        source: 'm3u',
        id: url,
        url,
        title: 'Synthetic Channel',
        category_id: 'live',
        added_at: '2026-06-20T08:00:00.000Z',
    });
    const payload = JSON.stringify({
        playlist: { items: [{ url: a, raw: 'x'.repeat(100_000) }] },
    });
    let sqlite: Database.Database;
    let statements: string[];
    let db: ReturnType<typeof drizzle<typeof schema>>;
    const read = (id = 'source') =>
        sqlite.prepare('SELECT * FROM playlists WHERE id = ?').get(id) as
            Record<string, string>;

    beforeEach(() => {
        statements = [];
        sqlite = new Database(':memory:', {
            verbose: (sql) => statements.push(String(sql)),
        });
        // Minimal schema: the operation must not depend on other columns.
        sqlite.exec(
            'CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, type TEXT, favorites TEXT, payload TEXT, recently_viewed TEXT)'
        );
        const insert = sqlite.prepare(
            'INSERT INTO playlists VALUES (?, ?, ?, ?, ?, ?)'
        );
        for (const [id, type, history] of [
            ['source', 'm3u-file', JSON.stringify([item(b)])],
            ['empty', 'm3u-url', null],
            ['broken', 'm3u-text', 'bad json'],
            ['portal', 'stalker', '[]'],
        ])
            insert.run(id, 'Synthetic source', type, '["fav"]', payload, history);
        db = drizzle(sqlite, { schema });
        statements.length = 0;
    });

    afterEach(() => sqlite.close());

    it('writes the history column without reading or rewriting the payload', () => {
        expect(touchM3uHistory(db, 'source', item(a), now)).toEqual({
            _id: 'source',
            recentlyViewed: [{ ...item(a), added_at: now }, item(b)],
        });

        expect(statements.some((sql) => /payload/i.test(sql))).toBe(false);
        expect(read().payload).toBe(payload);
        expect(read().favorites).toBe('["fav"]');
        expect(JSON.parse(read().recently_viewed)).toEqual([
            { ...item(a), added_at: now },
            item(b),
        ]);
    });

    it('moves a channel watched again to the front', () => {
        touchM3uHistory(db, 'source', item(a), now);
        const later = '2026-06-21T13:00:00.000Z';

        expect(
            touchM3uHistory(db, 'source', item(b), later).recentlyViewed
        ).toEqual([
            { ...item(b), added_at: later },
            { ...item(a), added_at: now },
        ]);
    });

    it.each(['empty', 'broken'])('starts a history for a %s one', (id) => {
        expect(touchM3uHistory(db, id, item(a), now).recentlyViewed).toEqual([
            { ...item(a), added_at: now },
        ]);
    });

    it('refuses other sources, missing sources and invalid items', () => {
        expect(() => touchM3uHistory(db, 'portal', item(a))).toThrow(
            'Source is not M3U'
        );
        expect(() => touchM3uHistory(db, 'missing', item(a))).toThrow(
            'M3U source no longer exists'
        );
        expect(() => touchM3uHistory(db, '', item(a))).toThrow(
            'Invalid M3U source'
        );
        expect(() => touchM3uHistory(db, 'source', { url: a })).toThrow(
            'Invalid M3U history item'
        );
        sqlite.exec("UPDATE playlists SET recently_viewed = '{}' WHERE id = 'source'");
        expect(() => touchM3uHistory(db, 'source', item(a))).toThrow(
            'Invalid M3U history state'
        );
    });

    it('leaves the row unchanged when the write fails', () => {
        const before = read();
        sqlite.exec(
            "CREATE TRIGGER fail_write AFTER UPDATE OF recently_viewed ON playlists BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END"
        );

        expect(() => touchM3uHistory(db, 'source', item(a))).toThrow();
        expect(read()).toEqual(before);
    });
});
