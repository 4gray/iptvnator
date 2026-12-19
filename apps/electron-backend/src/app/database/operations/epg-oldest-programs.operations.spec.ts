import Database from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { getOldestEpgProgramStarts } from './epg-oldest-programs.operations';

describe('getOldestEpgProgramStarts', () => {
    let sqlite: Database.Database;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        registerEpgTimestampFunction(sqlite);
        sqlite.exec(`
            INSERT INTO epg_channels (id, display_name, source_url) VALUES
            ('a', 'Synthetic A', 'source-a'),
            ('b', 'Synthetic B', 'source-b'),
            ('legacy', 'Synthetic Legacy', 'source-legacy'),
            ('other', 'Synthetic Other', 'source-other');
            INSERT INTO epg_programs (channel_id, title, start, stop, source_url) VALUES
            ('a', 'newer', '2026-03-05T03:04:05Z', '2026-03-05T04:04:05Z', 'source-a'),
            ('a', 'older', '2026-03-02T03:04:05Z', '2026-03-02T04:04:05Z', 'source-a'),
            ('b', 'compact', '20260301010203 +0000', '20260301020203 +0000', 'source-b'),
            ('legacy', 'legacy', '2026-11-20 13:30:00 GMT+1', '2026-11-20 14:30:00 GMT+1', 'source-legacy'),
            ('legacy', 'newer', '2026-12-01T00:00:00Z', '2026-12-01T01:00:00Z', 'source-legacy'),
            ('other', 'other', '2026-02-01T00:00:00Z', '2026-02-01T01:00:00Z', 'source-other')
        `);
    });

    afterEach(() => sqlite.close());

    it('returns the oldest retained programme for each requested source', () => {
        expect(
            getOldestEpgProgramStarts(sqlite, {
                sourceUrls: [
                    ' source-a ',
                    'source-a',
                    'source-b',
                    'source-legacy',
                    'missing',
                ],
            })
        ).toEqual({
            'source-a': '2026-03-02T03:04:05.000Z',
            'source-b': '2026-03-01T01:02:03.000Z',
            'source-legacy': '2026-11-20T12:30:00.000Z',
            missing: null,
        });
    });

    it('returns an empty result without opening a query for no sources', () => {
        expect(getOldestEpgProgramStarts(sqlite, { sourceUrls: [] })).toEqual(
            {}
        );
    });

    it('returns null entries instead of throwing when the table is unavailable', () => {
        sqlite.exec('DROP TABLE epg_programs');

        expect(
            getOldestEpgProgramStarts(sqlite, { sourceUrls: ['source-a'] })
        ).toEqual({ 'source-a': null });
    });
});
