import Database from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { findEpgAirings } from './epg-airings.operations';

// Synthetic guide, channels and titles only.
describe('findEpgAirings', () => {
    let sqlite: Database.Database;
    const nowMs = Date.parse('2031-04-02T18:30:00Z');

    beforeEach(() => {
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        sqlite.exec(`
            INSERT INTO epg_channels (id, display_name, source_url) VALUES
            ('harbour.one', 'Harbour One', 'source-a');
            INSERT INTO epg_programs (channel_id, title, start, stop, source_url) VALUES
            ('harbour.one', 'Glass Harbour', '2031-04-02T18:00:00Z', '2031-04-02T19:30:00Z', 'source-a'),
            ('harbour.one', 'Glass Harbour', '2031-04-01T18:00:00Z', '2031-04-01T19:30:00Z', 'source-a'),
            ('harbour.one', 'Paper Lanterns', '2031-04-02T20:00:00Z', '2031-04-02T21:30:00Z', 'source-a');
        `);
    });

    afterEach(() => sqlite.close());

    it('matches titles airing in the window from the worker connection', () => {
        const airings = findEpgAirings(
            sqlite,
            {
                queries: [{ key: 'movie:900101', titles: ['Glass Harbour'] }],
                fromMs: nowMs,
                toMs: nowMs + 48 * 3_600_000,
            },
            nowMs
        );

        expect(airings['movie:900101']).toEqual([
            expect.objectContaining({
                title: 'Glass Harbour',
                channelName: 'Harbour One',
                stream: null,
            }),
        ]);
        expect(airings['movie:900101'][0].start).toContain('2031-04-02T18:00');
    });

    describe('streams from a protected category', () => {
        const request = {
            queries: [{ key: 'movie:900101', titles: ['Glass Harbour'] }],
            fromMs: nowMs,
            toMs: nowMs + 48 * 3_600_000,
        };

        beforeEach(() => {
            sqlite.exec(`
                INSERT INTO playlists (id, name, type) VALUES ('p1', 'Synthetic', 'xtream');
                INSERT INTO categories (id, playlist_id, name, type, xtream_id, locked)
                VALUES (1, 'p1', 'Late night', 'live', 10, 1);
                INSERT INTO content (category_id, title, xtream_id, type, epg_channel_id)
                VALUES (1, 'Harbour One HD', 501, 'live', 'harbour.one');
            `);
        });

        const stream = (parentalLockActive?: boolean) =>
            findEpgAirings(sqlite, { ...request, parentalLockActive }, nowMs)[
                'movie:900101'
            ][0].stream;

        it('are withheld while the lock is active or unknown', () => {
            expect(stream(true)).toBeNull();
            expect(stream()).toBeNull();
        });

        it('are playable once the lock is off or the PIN was entered', () => {
            expect(stream(false)).toEqual(
                expect.objectContaining({ xtreamId: 501 })
            );
        });
    });
});
