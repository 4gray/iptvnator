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

    afterEach(() => sqlite.close());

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
        jest.restoreAllMocks();
    });
});
