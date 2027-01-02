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
    CHANNEL_SCHEDULE_LIMIT,
    EPG_BATCH_FAST_PATH_DISABLE_ENV,
    EPG_GUIDE_MAX_CHANNELS_PER_REQUEST,
    EPG_GUIDE_MAX_COVERAGE_KEYS_PER_REQUEST,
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
        sqlite
            .prepare(
                `INSERT INTO epg_channels(id, display_name, source_url)
            VALUES ('legacy', 'Märchen', ''), ('relay', 'Relay station', ?)`
            )
            .run(first);
        sqlite
            .prepare(
                `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
            VALUES ('legacy', NULL, 'Story', '2032-01-02T03:00:00Z', '2032-01-02T04:00:00Z'),
                   ('relay', ?, 'News', '2032-01-02T03:00:00Z', '2032-01-02T04:00:00Z')`
            )
            .run(second);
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

    it.each([
        'indexed',
        'scoped',
        'catalogue',
        'parallel',
        'duplicate',
        'independent',
    ])(
        'advances the row and schedule together at a shared end time (%s)',
        async (mode) => {
            sqlite.pragma('query_only = OFF');
            if (mode === 'indexed')
                sqlite.exec('CREATE TABLE epg_cache_version(version INTEGER)');
            sqlite
                .prepare(
                    `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
                     VALUES ('relay', ?, 'Next', '20320102053000 +0200', '2032-01-02T04:00:00Z')`
                )
                .run(second);
            if (mode === 'parallel' || mode === 'independent')
                sqlite
                    .prepare(
                        `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
                    VALUES ('relay', ?, 'Other', '2032-01-02T03:00:00Z', '2032-01-02T04:00:00Z')`
                    )
                    .run(mode === 'parallel' ? second : first);
            if (mode === 'duplicate') {
                sqlite
                    .prepare(
                        `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
                    SELECT channel_id, ?, title, start, stop FROM epg_programs WHERE channel_id = 'relay'`
                    )
                    .run(first);
            }
            sqlite.pragma('query_only = ON');

            const sourceUrls = mode === 'scoped' ? [second] : [];
            const current = async (nowMs: number) =>
                (
                    await queries.getCurrentProgramsBatch(
                        ['relay'],
                        { sourceUrls, nowMs },
                        'throw'
                    )
                )['relay'];
            const schedule = await queries.getChannelPrograms('relay', {
                sourceUrls,
            });
            const boundary = new Date(now).toISOString();
            if (mode === 'independent') {
                expect(await current(now)).toMatchObject({
                    title: 'Other',
                    stop: '2032-01-02T04:00:00.000Z',
                });
                expect(schedule.find((p) => p.title === 'Other')?.stop).toBe(
                    '2032-01-02T04:00:00.000Z'
                );
                expect(schedule.find((p) => p.title === 'News')?.stop).toBe(
                    boundary
                );
                return;
            }
            expect(await current(now - 1)).toMatchObject({ stop: boundary });
            expect(await current(now)).toMatchObject({ title: 'Next' });
            expect(schedule.map((p) => p.stop)).toEqual([
                ...(mode === 'parallel' ? [boundary] : []),
                boundary,
                '2032-01-02T04:00:00.000Z',
            ]);
            expect(schedule.at(-1)?.title).toBe('Next');
        }
    );

    it.each(['indexed', 'catalogue', 'scoped'])(
        'keeps the longest duplicate slot across a shared end handoff (%s)',
        async (mode) => {
            sqlite.pragma('query_only = OFF');
            if (mode === 'indexed')
                sqlite.exec('CREATE TABLE epg_cache_version(version INTEGER)');
            sqlite
                .prepare(
                    `INSERT INTO epg_programs(channel_id, source_url, title, start, stop, description)
                    VALUES ('relay', ?, 'News', '2032-01-02T03:00:00Z', '2032-01-02T04:00:00Z', 'Short'),
                           ('relay', ?, 'Next', '2032-01-02T03:30:00Z', '2032-01-02T04:00:00Z', NULL)`
                )
                .run(first, first);
            sqlite.pragma('query_only = ON');

            const sourceUrls = mode === 'scoped' ? [first, second] : [];
            const [news] = await queries.getChannelPrograms('relay', {
                sourceUrls,
            });
            expect(news).toMatchObject({
                title: 'News',
                stop: '2032-01-02T04:00:00.000Z',
                desc: null,
            });
            for (const nowMs of [now - 1, now]) {
                const rows = await queries.getCurrentProgramsBatch(
                    ['relay'],
                    { sourceUrls, nowMs },
                    'throw'
                );
                expect(rows['relay']).toEqual(news);
            }
        }
    );

    it('preserves different starts across guides with the same end', async () => {
        sqlite.pragma('query_only = OFF');
        sqlite
            .prepare(
                `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
            VALUES ('relay', ?, 'Film', '2032-01-02T03:05:00Z', '2032-01-02T04:00:00Z')`
            )
            .run(first);
        sqlite.pragma('query_only = ON');
        const schedule = await queries.getChannelPrograms('relay');
        expect(schedule.map((p) => [p.title, p.stop])).toEqual([
            ['News', '2032-01-02T04:00:00.000Z'],
            ['Film', '2032-01-02T04:00:00.000Z'],
        ]);
        for (const sourceUrls of [[], [second]]) {
            const rows = await queries.getCurrentProgramsBatch(
                ['relay'],
                { sourceUrls },
                'throw'
            );
            expect(rows['relay']).toMatchObject({
                title: 'News',
                stop: schedule[0].stop,
            });
        }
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

    it('resolves folded IDs and source names without leaking a different snapshot', async () => {
        for (const key of [' STATION ', 'Sunrise', 'sunRISE']) {
            expect(await queries.getChannelPrograms(key, scope)).toEqual([
                expect.objectContaining({ title: 'Sunrise' }),
            ]);
        }
        for (const key of ['Concert', 'First', ' ', 'missing']) {
            expect(
                await queries.getChannelPrograms(key, {
                    ...scope,
                    rejectOnError: true,
                })
            ).toEqual([]);
        }
        expect(
            (await queries.getChannelPrograms('First'))
                .map((p) => p.title)
                .sort()
        ).toEqual(['Concert', 'Sunrise']);
        expect(
            await queries.getChannelPrograms('missing', { rejectOnError: true })
        ).toEqual([]);
    });

    it('finds legacy rows by ID and Unicode name and retries unresolved batch candidates across sources', async () => {
        const story = expect.objectContaining({ title: 'Story' });
        for (const key of ['LEGACY', 'Märchen', 'MÄRCHEN']) {
            expect(await queries.getChannelPrograms(key, scope)).toEqual([
                story,
            ]);
        }
        expect(
            await queries.getCurrentProgramsBatch(
                [
                    ' station ',
                    'station',
                    'STATION',
                    'sunrise',
                    'legacy',
                    'MÄRCHEN',
                    'Relay station',
                    'missing',
                    ' ',
                ],
                scope,
                'throw'
            )
        ).toEqual({
            station: expect.objectContaining({ title: 'Sunrise' }),
            STATION: expect.objectContaining({ title: 'Sunrise' }),
            sunrise: expect.objectContaining({ title: 'Sunrise' }),
            legacy: story,
            MÄRCHEN: story,
            'Relay station': expect.objectContaining({ title: 'News' }),
            missing: null,
        });
        expect(
            await queries.getChannelPrograms('Relay station', {
                ...scope,
                rejectOnError: true,
            })
        ).toEqual([]);
    });

    it('extends the catch-up window without dropping the airing programme', async () => {
        sqlite.pragma('query_only = OFF');
        const insert = sqlite.prepare(
            `INSERT INTO epg_programs(channel_id, source_url, title, start, stop)
             VALUES ('station', ?, ?, ?, ?)`
        );
        const slot = (index: number) =>
            new Date(now - index * 1_800_000).toISOString();
        for (let i = 2; i <= 521; i++)
            insert.run(first, 'Past ' + i, slot(i), slot(i - 1));
        sqlite.pragma('query_only = ON');
        const ordinary = await queries.getChannelPrograms('station', scope);
        expect(ordinary).toHaveLength(CHANNEL_SCHEDULE_LIMIT);
        expect(ordinary[0].title).toBe('Past 500');
        const extended = await queries.getChannelPrograms('station', {
            ...scope,
            archiveDays: 14,
        });
        expect(extended).toHaveLength(521);
        expect(extended[0].title).toBe('Past 521');
        expect(extended.slice(-CHANNEL_SCHEDULE_LIMIT)).toEqual(ordinary);
        expect(extended.at(-1)?.title).toBe('Sunrise');
    });

    it('preserves scoped metadata and current programmes when switching between scans and chunks', async () => {
        const ids = [
            ...Array.from({ length: 510 }, (_, i) => 'ch-' + i),
            'SUNRISE',
            'MÄRCHEN',
        ];
        const read = async () => ({
            metadata: await queries.resolveChannelMetadata(ids, scope),
            current: await queries.getCurrentProgramsBatch(ids, scope, 'throw'),
        });
        const env = EPG_BATCH_FAST_PATH_DISABLE_ENV;
        const previous = process.env[env];
        try {
            delete process.env[env];
            const fast = await read();
            expect(fast.metadata['SUNRISE']?.id).toBe('station');
            expect(fast.metadata['MÄRCHEN']?.id).toBe('legacy');
            expect(fast.current['SUNRISE']?.title).toBe('Sunrise');
            expect(fast.current['MÄRCHEN']?.title).toBe('Story');
            expect(fast.current['ch-509']).toBeNull();
            process.env[env] = '1';
            expect(await read()).toEqual(fast);
        } finally {
            if (previous === undefined) delete process.env[env];
            else process.env[env] = previous;
        }
    });

    it('keeps matches beyond the SQLite variable limit and returns explicit misses on an empty guide', async () => {
        const ids = [
            ...Array.from({ length: 33_000 }, (_, i) => 'ch-' + i),
            'legacy',
        ];
        const current = await queries.getCurrentProgramsBatch(
            ids,
            { nowMs: now },
            'throw'
        );
        expect(Object.keys(current)).toHaveLength(ids.length);
        expect(current['legacy']?.title).toBe('Story');
        expect(current['ch-32999']).toBeNull();

        sqlite.pragma('query_only = OFF');
        sqlite.exec('DELETE FROM epg_programs');
        sqlite.pragma('query_only = ON');
        const empty = await queries.getCurrentProgramsBatch(
            ids,
            scope,
            'throw'
        );
        expect(Object.keys(empty)).toHaveLength(ids.length);
        expect(Object.values(empty).every((value) => value === null)).toBe(
            true
        );
    });

    it('returns independent lists for aliases and respects a half-open time window', async () => {
        const guide = new EpgGuideQueries(getDb, queries);
        const request = {
            ...windowRequest,
            sourceUrls: [],
            channelIds: [' station ', 'First', 'station', '__proto__'],
        };
        const results = await guide.getProgramsForChannels(request);
        expect(Object.keys(results)).toEqual(['station', 'First', '__proto__']);
        expect(results['First']).toHaveLength(2);
        expect(results['First']).toEqual(results['station']);
        expect(results['First']).not.toBe(results['station']);
        expect(results['__proto__']).toEqual([]);
        expect(await guide.getProgramCoverage(request)).toEqual([
            'station',
            'First',
        ]);
        const after = {
            ...request,
            fromMs: now + 1_800_000,
            toMs: now + 3_600_000,
        };
        expect((await guide.getProgramsForChannels(after))['station']).toEqual(
            []
        );
        expect(await guide.getProgramCoverage(after)).toEqual([]);
    });

    it('caps unique keys before lookup and logs counts only', async () => {
        const logger = { log: jest.fn(), error: jest.fn() };
        const guide = new EpgGuideQueries(getDb, queries, logger);
        const cap = EPG_GUIDE_MAX_COVERAGE_KEYS_PER_REQUEST;
        const keys = Array.from({ length: cap }, (_, i) => 'channel-' + i);
        const request = {
            ...windowRequest,
            channelIds: [' ', keys[0], ...keys, 'station'],
        };
        const limited = await guide.getProgramsForChannels(request);
        expect(Object.keys(limited)).toEqual(
            keys.slice(0, EPG_GUIDE_MAX_CHANNELS_PER_REQUEST)
        );
        expect(await guide.getProgramCoverage(request)).toEqual([]);
        expect(logger.log.mock.calls).toEqual([
            [
                '[EPG Guide]',
                'Guide programme request truncated',
                {
                    requested: cap + 1,
                    kept: EPG_GUIDE_MAX_CHANNELS_PER_REQUEST,
                },
            ],
            [
                '[EPG Guide]',
                'Guide coverage request truncated',
                { requested: cap + 1, kept: cap },
            ],
        ]);
    });

    it('rejects unusable windows and empty batches before acquiring a connection', async () => {
        const acquire = jest.fn(getDb);
        const reader = new EpgQueries({ getDb: acquire });
        const guide = new EpgGuideQueries(acquire, reader);
        for (const patch of [
            { fromMs: NaN },
            { toMs: windowRequest.fromMs },
            { channelIds: [' '] },
        ]) {
            const request = { ...windowRequest, ...patch };
            expect(await guide.getProgramsForChannels(request)).toEqual({});
            expect(await guide.getProgramCoverage(request)).toEqual([]);
        }
        expect(await reader.resolveChannelMetadata([' '])).toEqual({});
        expect(await reader.getCurrentProgramsBatch([])).toEqual({});
        expect(await reader.getCurrentProgramsBatch([' '])).toEqual({});
        expect(acquire).not.toHaveBeenCalled();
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
        expect(await reader.getAllChannels()).toEqual({
            channels: [],
            programs: [],
        });
        expect(await guide.getProgramsForChannels(windowRequest)).toEqual({
            station: [],
            unknown: [],
        });
        expect(logger.error).toHaveBeenCalled();
    });
});
