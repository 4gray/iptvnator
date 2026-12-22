import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import {
    registerEpgChannelKeyFoldFunction,
    registerEpgTimestampFunction,
} from '@iptvnator/shared/database/epg-time';
import * as schema from '@iptvnator/shared/database/schema';
import { EpgQueryService } from '../../events/epg-query.service';
import { getCurrentEpgPrograms } from './epg-current-programs.operations';

describe('getCurrentEpgPrograms', () => {
    let sqlite: Database.Database;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        __databaseConnectionTestHooks.createTables(sqlite);
        registerEpgTimestampFunction(sqlite);
        registerEpgChannelKeyFoldFunction(sqlite);
        sqlite.exec(`
            INSERT INTO epg_channels (id, display_name, source_url, updated_at)
            VALUES ('synthetic.news', 'Ünique News', 'https://guide.example.com/epg.xml', datetime('now'));
            INSERT INTO epg_programs (channel_id, title, start, stop, source_url)
            VALUES ('synthetic.news', 'Synthetic Bulletin', '2026-06-21T11:00:00Z',
                    '2026-06-21T13:00:00Z', 'https://guide.example.com/epg.xml');
        `);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    function configureGuide(mode = 'dedicated') {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_DISABLE_EPG_FAST_IMPORT: mode === 'disabled' ? '1' : '0',
        });
        if (mode !== 'catalogue') {
            sqlite.exec(`CREATE TABLE epg_cache_version(version INTEGER PRIMARY KEY);
                         INSERT INTO epg_cache_version VALUES(1)`);
        }
        if (mode === 'missing index')
            sqlite.exec('DROP INDEX idx_epg_programs_time_range');
        return drizzle(sqlite, { schema });
    }

    it('reads the airing programme through the given connection, folding non-ASCII names', async () => {
        const result = await getCurrentEpgPrograms(
            drizzle(sqlite, { schema }),
            {
                channelIds: ['ünique news', 'Missing channel'],
                options: { nowMs: Date.parse('2026-06-21T12:00:00Z') },
            }
        );

        expect(result['ünique news']).toMatchObject({
            title: 'Synthetic Bulletin',
        });
        expect(result['Missing channel']).toBeNull();
    });

    it('rejects when the query fails, so main can read instead', async () => {
        sqlite.exec('DROP TABLE epg_programs');

        await expect(
            getCurrentEpgPrograms(drizzle(sqlite, { schema }), {
                channelIds: ['synthetic.news'],
            })
        ).rejects.toThrow(/epg_programs/);
    });

    it('keeps the latest end and matching metadata for a shared airing without replacing it with a later show', async () => {
        const db = configureGuide();
        sqlite.exec(`
                UPDATE epg_programs SET description = 'Full listing';
                INSERT INTO epg_programs(channel_id, title, start, stop, source_url, description) VALUES
                    ('synthetic.news', 'Synthetic Bulletin', '2026-06-21T11:00:00Z',
                     '2026-06-21T12:15:00Z', 'https://short.example', 'Short listing'),
                    ('synthetic.news', 'Later show', '2026-06-21T11:30:00Z',
                     '2026-06-21T14:00:00Z', 'https://later.example', 'Another slot');
            `);
        const request = {
            channelIds: ['synthetic.news'],
            options: { nowMs: Date.parse('2026-06-21T12:00:00Z') },
        };
        const result = await getCurrentEpgPrograms(db, request);
        expect(result['synthetic.news']).toMatchObject({
            title: 'Synthetic Bulletin',
            stop: '2026-06-21T13:00:00.000Z',
            desc: 'Full listing',
        });
    });

    it.each([
        ['2026-06-21T00:00:00.000Z', '2026-06-21T00:01:00.000Z'],
        ['2026-06-21T02:00:00+02:00', '2026-06-21T02:01:00+02:00'],
        ['20260620230000 +0000', '20260621000100 +0000'],
        ['2026-06-20T23:00:00Z', '2026-06-20T24:00:00.000Z'],
        ['2026-06-20T23:00:00Z', '2026-06-21T00:00:00.00 Z'],
        ['2026-06-21T00:00:00.00\u00a0Z', '2026-06-21T00:01:00Z'],
    ])(
        'keeps the inclusive airing boundary for %s through %s',
        async (start, stop) => {
            const db = configureGuide();
            sqlite
                .prepare('UPDATE epg_programs SET start = ?, stop = ?')
                .run(start, stop);
            const result = await getCurrentEpgPrograms(db, {
                channelIds: ['synthetic.news'],
                options: { nowMs: Date.parse('2026-06-21T00:00:00.000Z') },
            });
            expect(result['synthetic.news']?.title).toBe('Synthetic Bulletin');
        }
    );

    it.each([
        { mode: 'dedicated', indexed: true },
        { mode: 'catalogue', indexed: false },
        { mode: 'missing index', indexed: false },
        { mode: 'scoped', indexed: false },
        { mode: 'disabled', indexed: false },
    ])(
        'selects the time index only for unscoped guide reads ($mode)',
        async ({ mode, indexed }) => {
            const db = configureGuide(mode);
            const prepare = jest.spyOn(sqlite, 'prepare');
            const request = {
                channelIds: ['synthetic.news'],
                options: {
                    nowMs: Date.parse('2026-06-21T12:00:00Z'),
                    sourceUrls:
                        mode === 'scoped'
                            ? ['https://guide.example.com/epg.xml']
                            : [],
                },
            };
            for (let i = 0; i < 2; i++) {
                const result = await getCurrentEpgPrograms(db, request);
                expect(result['synthetic.news']?.title).toBe(
                    'Synthetic Bulletin'
                );
            }
            const statements = prepare.mock.calls.map(
                ([statement]) => statement
            );
            const lookups = statements.filter((statement) =>
                /group by|row_number/i.test(statement)
            );
            expect(lookups).toHaveLength(2);
            for (const lookup of lookups) {
                expect(
                    /indexed by idx_epg_programs_time_range/i.test(lookup)
                ).toBe(indexed);
            }
            expect(
                statements.filter((statement) =>
                    /sqlite_schema/.test(statement)
                ).length
            ).toBeLessThanOrEqual(1);
        }
    );

    it('folds only strings', () => {
        const fold = sqlite.prepare('SELECT epg_fold_channel_key(?) AS value');
        expect(fold.get('ÄB')).toEqual({ value: 'äb' });
        expect(fold.get(7)).toEqual({ value: null });
    });

    it('has no connection unless one is injected', async () => {
        jest.spyOn(console, 'error').mockImplementation();
        // The service logs a failed read and answers with no programmes.
        await expect(
            new EpgQueryService('[Test EPG]').getCurrentProgramsBatch(['a'])
        ).resolves.toEqual({});
    });
});
