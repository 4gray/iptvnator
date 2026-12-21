import Database from 'better-sqlite3';
import {
    __databaseConnectionTestHooks,
    hasEpgStartSearchIndex,
} from '@iptvnator/shared/database';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { searchEpgPrograms } from './epg-search.operations';

const SOURCE = 'https://guide.example/epg.xml';

describe('programme search on an unindexed SQLite cache', () => {
    let sqlite: Database.Database;
    let candidatePages: number;

    beforeEach(() => {
        candidatePages = 0;
        sqlite = new Database(':memory:', {
            verbose: (statement) => {
                if (
                    typeof statement === 'string' &&
                    statement.trimStart().startsWith('SELECT p.id,') &&
                    statement.includes('ORDER BY start_at NULLS LAST, id')
                ) {
                    candidatePages++;
                }
            },
        });
        registerEpgTimestampFunction(sqlite);
        __databaseConnectionTestHooks.createTables(sqlite);
        sqlite.exec(`
            INSERT INTO epg_channels (id, display_name, source_url)
            VALUES ('synthetic', 'Synthetic Channel', 'https://guide.example/epg.xml')
        `);
        expect(hasEpgStartSearchIndex(sqlite)).toBe(false);
    });

    afterEach(() => sqlite.close());

    function insert(title: string, start: string, stop = '') {
        sqlite
            .prepare(
                `INSERT INTO epg_programs (channel_id, title, start, stop, source_url)
                 VALUES ('synthetic', ?, ?, ?, ?)`
            )
            .run(title, start, stop, SOURCE);
    }

    it('does not scan unrelated later rows after sampling enough matches', () => {
        sqlite.exec(`
            WITH RECURSIVE sequence(i) AS (
                VALUES (1) UNION ALL SELECT i + 1 FROM sequence WHERE i < 10000
            )
            INSERT INTO epg_programs (channel_id, title, start, stop, source_url)
            SELECT 'synthetic',
                CASE WHEN i <= 20 THEN 'Matching Bulletin' ELSE 'Other Listing' END,
                CASE WHEN i <= 20 THEN strftime('%Y-%m-%dT%H:%M:%SZ', '2026-06-21', '+' || i || ' minutes')
                    ELSE strftime('%Y-%m-%dT%H:%M:%SZ', '2026-07-01', '+' || i || ' minutes') END,
                '', 'https://guide.example/epg.xml'
            FROM sequence
        `);
        let titleReads = 0;
        sqlite.function('like', (_pattern, value) => {
            if (typeof value !== 'string') return 0;
            titleReads++;
            return Number(value === 'Matching Bulletin');
        });

        const results = searchEpgPrograms(sqlite, {
            term: 'matching',
            limit: 20,
        });

        expect(results).toHaveLength(20);
        expect(titleReads).toBeLessThan(100);
        expect(candidatePages).toBe(1);
    });

    it('includes earlier normalized starts outside the sampled raw ISO range', () => {
        for (let i = 0; i < 140; i++) {
            insert(`Sample Bulletin ${i}`, '2026-06-21T10:00:00Z');
        }
        insert('Compact Bulletin', '20260622090000 +2359');
        insert('Padded Bulletin', '\uFEFF2026-06-22 07:00:00 GMT+2300');
        insert('Offset Bulletin', '2026-06-22T07:30:00+23:00');
        insert('Spaced Bulletin', '2026-06-22\u00a006:30:00+23:00');

        expect(
            searchEpgPrograms(sqlite, { term: 'bulletin', limit: 4 }).map(
                ({ title, start }) => ({ title, start })
            )
        ).toEqual([
            {
                title: 'Spaced Bulletin',
                start: '2026-06-21T07:30:00.000Z',
            },
            {
                title: 'Padded Bulletin',
                start: '2026-06-21T08:00:00.000Z',
            },
            {
                title: 'Offset Bulletin',
                start: '2026-06-21T08:30:00.000Z',
            },
            {
                title: 'Compact Bulletin',
                start: '2026-06-21T09:01:00.000Z',
            },
        ]);
    });

    it('returns a cached listing with a short GMT offset', () => {
        insert(
            'Synthetic Bulletin',
            '2026-06-21 10:00:00 GMT+1',
            '2026-06-21 11:00:00 GMT+1'
        );

        expect(
            searchEpgPrograms(sqlite, { term: 'bulletin', limit: 1 })
        ).toEqual([
            expect.objectContaining({
                start: '2026-06-21T09:00:00.000Z',
                stop: '2026-06-21T10:00:00.000Z',
            }),
        ]);
    });

    it.each(['(CET)', '(CET) (Winter Schedule)', '(CET (Winter Schedule))'])(
        'returns a cached listing with GMT offset annotations %s',
        (annotations) => {
            insert(
                'Synthetic Bulletin',
                `2026-06-21 10:00:00 GMT+0100 ${annotations}`,
                `2026-06-21 11:00:00 GMT+0100 ${annotations}`
            );

            expect(
                searchEpgPrograms(sqlite, { term: 'bulletin', limit: 1 })
            ).toEqual([
                expect.objectContaining({
                    start: '2026-06-21T09:00:00.000Z',
                    stop: '2026-06-21T10:00:00.000Z',
                }),
            ]);
        }
    );

    it('continues past duplicate pages and keeps a later valid end at the limit', () => {
        for (let i = 0; i < 280; i++) {
            insert('Synthetic Bulletin', '2026-06-21T10:00:00Z');
        }
        insert(
            'Synthetic Bulletin',
            '20260621110000 +0100',
            '2026-06-21T10:25:00Z'
        );
        insert('Synthetic Follow-up', '2026-06-23T12:00:00Z');

        expect(
            searchEpgPrograms(sqlite, { term: 'synthetic', limit: 1 })
        ).toEqual([
            expect.objectContaining({
                title: 'Synthetic Bulletin',
                stop: '2026-06-21T10:25:00.000Z',
            }),
        ]);
        expect(
            searchEpgPrograms(sqlite, { term: 'synthetic', limit: 2 }).map(
                ({ title }) => title
            )
        ).toEqual(['Synthetic Bulletin', 'Synthetic Follow-up']);
    });
    it('recovers a timed copy without scanning more pages after filling the limit', () => {
        insert('Synthetic Bulletin', '2026-06-21T10:00:00Z');
        for (let i = 0; i < 280; i++) {
            insert(`Unrelated Bulletin ${i}`, '2026-06-21T10:00:00Z');
        }
        insert(
            'Synthetic Bulletin',
            '20260621110000 +0100',
            '2026-06-21T10:25:00Z'
        );

        expect(
            searchEpgPrograms(sqlite, { term: 'bulletin', limit: 1 })
        ).toEqual([
            expect.objectContaining({
                title: 'Synthetic Bulletin',
                stop: '2026-06-21T10:25:00.000Z',
            }),
        ]);
        expect(candidatePages).toBe(1);
    });
    it('seeks by channel for a missing end and keeps the earliest matching row ID', () => {
        sqlite.exec(`
            CREATE INDEX IF NOT EXISTS idx_epg_programs_source ON epg_programs(source_url);
            CREATE INDEX IF NOT EXISTS idx_epg_programs_source_time_range ON epg_programs(source_url, channel_id, start, stop);
        `);
        insert('Synthetic Bulletin', '2026-06-21T10:00:00Z');
        insert(
            'Synthetic Bulletin',
            '20260621110000 +0100',
            '2026-06-21T10:50:00Z'
        );
        insert(
            'Synthetic Bulletin',
            '2026-06-21T10:00:00.000Z',
            '2026-06-21T10:25:00Z'
        );
        const prepare = jest.spyOn(sqlite, 'prepare');
        const results = searchEpgPrograms(sqlite, {
            term: 'bulletin',
            limit: 1,
        });
        expect(results[0].stop).toBe('2026-06-21T10:50:00.000Z');

        const lookup = prepare.mock.calls.find(([sql]) =>
            sql.includes('p.title = @title')
        )?.[0];
        expect(lookup).toBeDefined();
        const plan = sqlite
            .prepare<unknown[], { detail: string }>(
                `EXPLAIN QUERY PLAN ${lookup}`
            )
            .all({
                pattern: '%bulletin%',
                channel: 'synthetic',
                sourceUrl: SOURCE,
                title: 'Synthetic Bulletin',
                startAt: 0,
            });
        expect(
            plan.some(
                ({ detail }) =>
                    detail.startsWith('SEARCH p ') &&
                    detail.includes('channel_id=?')
            )
        ).toBe(true);
    });

    it('streams the remaining range once when duplicates consume the first page', () => {
        for (let i = 0; i < 1_000; i++) {
            insert('Duplicated Bulletin', '2026-06-21T10:00:00Z');
        }
        insert(
            'Duplicated Bulletin',
            '20260621110000 +0100',
            '2026-06-21T10:25:00Z'
        );
        insert('Later Bulletin', '2026-06-25T10:00:00Z');

        expect(
            searchEpgPrograms(sqlite, { term: 'bulletin', limit: 20 })
        ).toEqual([
            expect.objectContaining({
                title: 'Duplicated Bulletin',
                stop: '2026-06-21T10:25:00.000Z',
            }),
            expect.objectContaining({ title: 'Later Bulletin' }),
        ]);
        expect(candidatePages).toBe(2);
    });
});
