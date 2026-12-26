import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
} from '@iptvnator/shared/database/epg-cache';
import {
    registerEpgChannelKeyFoldFunction,
    registerEpgTimestampFunction,
} from '@iptvnator/shared/database/epg-time';
import * as schema from '@iptvnator/shared/database/schema';
import {
    EpgGuideQueries,
    EpgQueries,
    type EpgDatabase,
    isEpgSourceFresh,
    searchEpgPrograms,
} from './index';

const now = Date.parse('2032-01-02T03:30:00Z');
const first = 'https://guide.test/one';
const second = 'https://guide.test/two';
const scope = { sourceUrls: [first] };
const windowRequest = {
    ...scope,
    channelIds: ['station', 'unknown'],
    fromMs: now - 60_000,
    toMs: now + 60_000,
};

describe('guide reads on a standalone database without the desktop catalogue', () => {
    let sqlite: Database.Database;
    let db: EpgDatabase;
    let queries: EpgQueries;
    const getDb = async () => db;
    const options = { getDb, nowMs: () => now };

    beforeEach(() => {
        sqlite = new Database(':memory:');
        for (const sql of [...EPG_CACHE_SCHEMA, ...EPG_CACHE_SOURCE_INDEXES])
            sqlite.exec(sql);
        registerEpgTimestampFunction(sqlite);
        registerEpgChannelKeyFoldFunction(sqlite);
        sqlite
            .prepare(
                "INSERT INTO epg_channels(id, display_name,source_url) VALUES ('station','First',?)"
            )
            .run(first);
        for (const [source, title] of [
            [first, 'Sunrise'],
            [second, 'Concert'],
        ]) {
            sqlite
                .prepare(
                    `INSERT INTO epg_channel_sources
                    (channel_id, source_url, display_name, updated_at)
                VALUES ('station', ?, ?, '2032-01-02T03:00:00Z')`
                )
                .run(source, title);
            sqlite
                .prepare(
                    `INSERT INTO epg_programs
                    (channel_id, source_url, title, start, stop)
                VALUES ('station', ?, ?, '2032-01-02T05:00:00+02:00', '2032-01-02T06:00:00+02:00')`
                )
                .run(source, title);
        }
        sqlite
            .prepare(
                "INSERT INTO epg_channel_names VALUES ('station', ?, 'Alternate')"
            )
            .run(first);
        sqlite.pragma('query_only = ON');
        db = drizzle(sqlite, { schema });
        queries = new EpgQueries(options);
    });
    afterEach(() => sqlite.close());

    it('keeps schedule, batch, programme window and coverage within the requested source', async () => {
        const guide = new EpgGuideQueries(getDb, queries);
        const programme = expect.objectContaining({ title: 'Sunrise' });
        expect(await queries.getChannelPrograms('station', scope)).toEqual([
            programme,
        ]);
        expect(
            await queries.getCurrentProgramsBatch(
                ['station', 'unknown'],
                scope,
                'throw'
            )
        ).toEqual({
            station: programme,
            unknown: null,
        });
        expect(await guide.getProgramsForChannels(windowRequest)).toEqual({
            station: [programme],
            unknown: [],
        });
        expect(await guide.getProgramCoverage(windowRequest)).toEqual([
            'station',
        ]);
        expect(
            await queries.getChannelPrograms('station', {
                sourceUrls: [second],
            })
        ).toEqual([expect.objectContaining({ title: 'Concert' })]);
        expect(sqlite.inTransaction).toBe(false);
        expect(sqlite.open).toBe(true);
    });

    it('uses the injected mapping only for the single-channel schedule', async () => {
        const resolveMapping = jest.fn().mockResolvedValue('station');
        const reader = new EpgQueries({ ...options, resolveMapping });
        expect(await reader.getChannelPrograms(' manual ', scope)).toEqual([
            expect.objectContaining({ title: 'Sunrise' }),
        ]);
        expect(resolveMapping).toHaveBeenCalledWith(db, 'manual');
        await reader.getCurrentProgramsBatch(['station'], scope);
        expect(resolveMapping).toHaveBeenCalledTimes(1);
    });

    it('keeps name aliases, metadata, freshness and search available without a catalogue', async () => {
        expect((await queries.getAllChannels()).channels).toContainEqual({
            id: 'station',
            displayName: 'Alternate',
        });
        expect(
            (await queries.getChannelMetadata(['station'], scope))['station']
                ?.id
        ).toBe('station');
        expect(await isEpgSourceFresh(db, first, '2032-01-02T02:00:00Z')).toBe(
            true
        );
        expect(await isEpgSourceFresh(db, first, '2032-01-02T03:01:00Z')).toBe(
            false
        );
        expect(await isEpgSourceFresh(db, 'missing', '2032-01-01')).toBe(false);
        expect(
            searchEpgPrograms(sqlite, { term: 'Sunrise', limit: 5 })
        ).toHaveLength(1);
    });

    it('preserves strict worker failures and fail-soft renderer reads', async () => {
        const error = new Error('guide offline');
        const getDb = async (): Promise<EpgDatabase> => {
            throw error;
        };
        const logger = { log: jest.fn(), error: jest.fn() };
        const reader = new EpgQueries({ getDb, logger });
        const guide = new EpgGuideQueries(getDb, reader, logger);
        await expect(
            reader.getCurrentProgramsBatch(['station'], {}, 'throw')
        ).rejects.toBe(error);
        expect(await reader.getCurrentProgramsBatch(['station'])).toEqual({});
        await expect(
            reader.getChannelPrograms('station', { rejectOnError: true })
        ).rejects.toThrow('XMLTV schedule unavailable');
        expect(await reader.getChannelPrograms('station')).toEqual([]);
        await expect(reader.resolveChannelMetadata(['station'])).rejects.toBe(
            error
        );
        expect(await reader.getChannelMetadata(['station'])).toEqual({});
        await expect(guide.getProgramCoverage(windowRequest)).rejects.toBe(
            error
        );
        expect(logger.error).toHaveBeenCalled();
    });
});
