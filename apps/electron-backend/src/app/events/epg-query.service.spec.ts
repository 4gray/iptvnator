import Database from 'better-sqlite3';
import type { SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { QueryBuilder, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { EpgQueryService } from './epg-query.service';

const getDatabase = jest.fn();

function flattenSql(value: unknown, seen = new Set<unknown>()): string {
    if (
        value === null ||
        value === undefined ||
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    ) {
        return String(value ?? '');
    }

    if (seen.has(value)) {
        return '';
    }
    seen.add(value);

    if (Array.isArray(value)) {
        return value.map((item) => flattenSql(item, seen)).join(' ');
    }

    const sqlLike = value as {
        name?: unknown;
        queryChunks?: unknown[];
        value?: unknown[];
    };

    if (Array.isArray(sqlLike.queryChunks)) {
        return sqlLike.queryChunks
            .map((chunk) => flattenSql(chunk, seen))
            .join(' ');
    }

    if (Array.isArray(sqlLike.value)) {
        return sqlLike.value.join(' ');
    }

    // Bound parameters (`sql\`${now}\``) carry a scalar value.
    if (typeof sqlLike.value === 'string') {
        return sqlLike.value;
    }

    if (typeof sqlLike.name === 'string') {
        return sqlLike.name;
    }

    return '';
}

function createSelectChain(
    whereResult: unknown,
    whereCalls: unknown[]
): { from: jest.Mock } {
    const where = jest.fn((condition: unknown) => {
        whereCalls.push(condition);
        return whereResult;
    });
    return {
        from: jest.fn(() => ({
            leftJoin: jest.fn().mockReturnThis(),
            where,
        })),
    };
}

function createLimitedSelectChain(
    limitResult: unknown,
    whereCalls: unknown[]
): { from: jest.Mock } {
    const chain: Record<string, jest.Mock> = {
        limit: jest.fn().mockResolvedValue(limitResult),
    };
    // groupBy/orderBy are optional links in the various query shapes; each
    // returns the chain so where().groupBy().orderBy().limit() (and any
    // subset) resolves to the same data.
    chain.groupBy = jest.fn(() => chain);
    chain.having = jest.fn(() => chain);
    chain.orderBy = jest.fn(() => chain);
    const where = jest.fn((condition: unknown) => {
        whereCalls.push(condition);
        return chain;
    });
    return {
        from: jest.fn(() => ({ where })),
    };
}

/** Program-query chain: from().where().groupBy().orderBy().limit(). */
function createProgramChain(rows: unknown): { from: jest.Mock } {
    const chain: Record<string, jest.Mock> = {
        limit: jest.fn().mockResolvedValue(rows),
    };
    chain.groupBy = jest.fn(() => chain);
    chain.having = jest.fn(() => chain);
    chain.orderBy = jest.fn(() => chain);
    return {
        from: jest.fn(() => chain),
    };
}

describe('EpgQueryService', () => {
    let service: EpgQueryService;

    beforeEach(() => {
        getDatabase.mockReset();
        service = new EpgQueryService('[Test EPG]', undefined, getDatabase);
    });

    it.each(['unscoped', 'snapshot', 'legacy owner'])(
        'uses the channel-name indexes for an exact active %s schedule match',
        async (scope) => {
            const source = 'https://guide.example/north.xml';
            const name = 'Chaîne de test';
            const statements: string[] = [];
            const sqlite = new Database(':memory:', {
                verbose: (statement) => statements.push(String(statement)),
            });
            try {
                __databaseConnectionTestHooks.createTables(sqlite);
                registerEpgTimestampFunction(sqlite);
                sqlite
                    .prepare(
                        'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
                    )
                    .run(
                        'synthetic',
                        scope === 'snapshot' ? 'Other Source Name' : name,
                        source
                    );
                if (scope === 'snapshot') {
                    sqlite
                        .prepare(
                            'INSERT INTO epg_channel_sources (channel_id, source_url, display_name) VALUES (?, ?, ?)'
                        )
                        .run('synthetic', source, name);
                }
                sqlite
                    .prepare(
                        `INSERT INTO epg_programs (channel_id, title, start, stop, source_url)
                    VALUES ('synthetic', 'Synthetic Bulletin', '2026-06-21T11:00:00Z', '2026-06-21T13:00:00Z', ?)`
                    )
                    .run(source);
                getDatabase.mockResolvedValue(drizzle(sqlite));

                const schedule = await service.getChannelPrograms(name, {
                    sourceUrls: scope === 'unscoped' ? [] : [source],
                    nowMs: Date.parse('2026-06-21T12:00:00Z'),
                });
                expect(schedule.map(({ title }) => title)).toEqual([
                    'Synthetic Bulletin',
                ]);

                const nameQueries = statements.filter(
                    (statement) =>
                        /^select [\s\S]*from "epg_channels"/i.test(statement) &&
                        /"updated_at" IS NOT NULL/i.test(statement)
                );
                expect(nameQueries).toHaveLength(1);
                const plan = sqlite
                    .prepare(`EXPLAIN QUERY PLAN ${nameQueries[0]}`)
                    .all() as { detail: string }[];
                const steps = plan.map(({ detail }) => detail);
                expect(steps).toContainEqual(
                    expect.stringContaining(
                        'idx_epg_channels_name (display_name=?)'
                    )
                );
                expect(steps).not.toContainEqual(
                    expect.stringMatching(/^SCAN epg_channel(?:s|_sources)\b/)
                );
                if (scope !== 'unscoped') {
                    expect(steps).toContainEqual(
                        expect.stringContaining(
                            'idx_epg_channel_sources_name (display_name=? AND source_url=?)'
                        )
                    );
                }
                if (scope === 'snapshot') {
                    await expect(
                        service.getChannelPrograms('Other Source Name', {
                            sourceUrls: [source],
                            nowMs: Date.parse('2026-06-21T12:00:00Z'),
                        })
                    ).resolves.toEqual([]);
                }
            } finally {
                sqlite.close();
            }
        }
    );

    it('distinguishes a failed schedule lookup when requested by the guide', async () => {
        getDatabase.mockRejectedValue(new Error('synthetic database failure'));
        await expect(
            service.getChannelPrograms('synthetic.channel')
        ).resolves.toEqual([]);
        await expect(
            service.getChannelPrograms('synthetic.channel', {
                rejectOnError: true,
            })
        ).rejects.toThrow('XMLTV schedule unavailable');
    });

    it('returns each primary XMLTV name and each distinct source alias to the renderer', async () => {
        const primaryRows = [
            { id: 'guide.synthetic1', displayName: 'Sample League 2' },
            { id: 'single.name', displayName: 'Single Name' },
        ];
        const aliasRows = [
            { id: 'guide.synthetic1', displayName: 'Sample League 2 HD' },
            { id: 'guide.synthetic1', displayName: 'Sample League 2' },
            { id: 'guide.synthetic2', displayName: 'Sample League 2 HD' },
        ];
        const select = jest
            .fn()
            .mockReturnValueOnce({
                from: jest.fn(() => ({
                    orderBy: jest.fn().mockResolvedValue(primaryRows),
                })),
            })
            .mockReturnValueOnce({
                from: jest.fn(() => ({
                    orderBy: jest.fn().mockResolvedValue(aliasRows),
                })),
            });
        getDatabase.mockResolvedValue({ select });

        await expect(service.getAllChannels()).resolves.toEqual({
            channels: [
                { id: 'guide.synthetic1', displayName: 'Sample League 2' },
                { id: 'guide.synthetic1', displayName: 'Sample League 2 HD' },
                { id: 'guide.synthetic2', displayName: 'Sample League 2 HD' },
                { id: 'single.name', displayName: 'Single Name' },
            ],
            programs: [],
        });
    });

    it('scopes display-name current program fallback by program source ownership for shared channels', async () => {
        const whereCalls: unknown[] = [];
        const select = jest
            .fn()
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce(createSelectChain([], whereCalls))
            .mockReturnValueOnce(createSelectChain([], whereCalls));

        getDatabase.mockResolvedValue({ select });

        await service.getCurrentProgramsBatch(['Shared Channel'], {
            sourceUrls: ['https://second.example.com/guide.xml'],
        });

        const channelScopeSql = whereCalls.map((condition) =>
            flattenSql(condition)
        );

        expect(
            channelScopeSql.some(
                (condition) =>
                    condition.includes('EXISTS') &&
                    condition.includes('channel_id') &&
                    condition.includes('source_url')
            )
        ).toBe(true);
    });

    it('falls back to legacy unscoped current programs after a scoped batch miss', async () => {
        const whereCalls: unknown[] = [];
        const select = jest
            .fn()
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce(
                createLimitedSelectChain(
                    [
                        {
                            id: 1,
                            channelId: 'legacy-channel',
                            start: '2026-06-21T17:00:00.000Z',
                            stop: '2026-06-21T18:00:00.000Z',
                            title: 'Legacy Guide Program',
                            description: null,
                            category: null,
                            iconUrl: null,
                            rating: null,
                            episodeNum: null,
                            sourceUrl: null,
                        },
                    ],
                    whereCalls
                )
            );

        getDatabase.mockResolvedValue({ select });

        const result = await service.getCurrentProgramsBatch(
            ['legacy-channel'],
            {
                sourceUrls: ['https://playlist.example.com/guide.xml'],
            }
        );

        expect(result['legacy-channel']?.title).toBe('Legacy Guide Program');
        expect(
            whereCalls
                .map((condition) => flattenSql(condition).toLowerCase())
                .some(
                    (condition) =>
                        condition.includes('source_url') &&
                        condition.includes('is null')
                )
        ).toBe(true);
    });

    it('resolves display-name current program fallback in batched queries', async () => {
        const whereCalls: unknown[] = [];
        const select = jest
            .fn()
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce(
                createSelectChain(
                    [
                        {
                            id: 'guide-news',
                            displayName: 'News Channel',
                            iconUrl: null,
                        },
                        {
                            id: 'guide-sports',
                            displayName: 'Sports Channel',
                            iconUrl: null,
                        },
                    ],
                    whereCalls
                )
            )
            .mockReturnValueOnce(
                createLimitedSelectChain(
                    [
                        {
                            id: 1,
                            channelId: 'guide-news',
                            start: '2026-06-21T17:00:00.000Z',
                            stop: '2026-06-21T18:00:00.000Z',
                            title: 'News Now',
                            description: null,
                            category: null,
                            iconUrl: null,
                            rating: null,
                            episodeNum: null,
                            sourceUrl: 'https://playlist.example.com/guide.xml',
                        },
                        {
                            id: 2,
                            channelId: 'guide-sports',
                            start: '2026-06-21T17:00:00.000Z',
                            stop: '2026-06-21T18:00:00.000Z',
                            title: 'Sports Now',
                            description: null,
                            category: null,
                            iconUrl: null,
                            rating: null,
                            episodeNum: null,
                            sourceUrl: 'https://playlist.example.com/guide.xml',
                        },
                    ],
                    whereCalls
                )
            );

        getDatabase.mockResolvedValue({ select });

        const result = await service.getCurrentProgramsBatch(
            ['News Channel', 'Sports Channel'],
            {
                sourceUrls: ['https://playlist.example.com/guide.xml'],
            }
        );

        expect(result['News Channel']?.title).toBe('News Now');
        expect(result['Sports Channel']?.title).toBe('Sports Now');
        expect(select).toHaveBeenCalledTimes(4);
    });

    it('compares current-programme windows using normalized SQLite instants', async () => {
        const whereCalls: unknown[] = [];
        const select = jest.fn().mockReturnValueOnce(
            createLimitedSelectChain(
                [
                    {
                        id: 1,
                        channelId: 'ch',
                        start: '2026-06-29T23:25:00+03:00',
                        stop: '2026-06-30T00:30:00+03:00',
                        title: 'Now',
                        description: null,
                        category: null,
                        iconUrl: null,
                        rating: null,
                        episodeNum: null,
                        sourceUrl: 'https://example.com/guide.xml',
                    },
                ],
                whereCalls
            )
        );
        getDatabase.mockResolvedValue({ select });

        await service.getCurrentProgramsBatch(['ch'], {
            sourceUrls: ['https://example.com/guide.xml'],
        });

        const flattened = whereCalls.map((condition) =>
            flattenSql(condition).toLowerCase()
        );
        // Stored timestamps carry an offset (+03:00) while `now` is UTC (…Z);
        // a raw string compare would be off by the offset, so both sides must be
        // normalized before comparison.
        expect(
            flattened.some((condition) => condition.includes('julianday'))
        ).toBe(true);
    });

    it('evaluates "currently airing" at the caller-supplied instant', async () => {
        const whereCalls: unknown[] = [];
        const select = jest
            .fn()
            .mockReturnValue(createLimitedSelectChain([], whereCalls));
        getDatabase.mockResolvedValue({ select });
        // The renderer hands over its wall clock shifted into the provider's
        // EPG clock (display offset); the SQL must compare against exactly that.
        const nowMs = Date.parse('2026-06-29T20:30:00.000Z');

        await service.getCurrentProgramsBatch(['ch'], {
            sourceUrls: ['https://example.com/guide.xml'],
            nowMs,
        });

        const flattened = whereCalls.map((condition) => flattenSql(condition));
        expect(
            flattened.some((condition) =>
                condition.includes('2026-06-29T20:30:00.000Z')
            )
        ).toBe(true);
        expect(flattened.join(' ')).toContain('2026-06-27T20:30:00.000Z');
        expect(flattened.join(' ')).toContain('2026-07-01T20:30:00.000Z');
    });

    it('falls back to the main-process clock for a missing or corrupt instant', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-06-29T21:00:00.000Z'));
        try {
            for (const nowMs of [undefined, Number.NaN, 1e20, -1e20]) {
                const whereCalls: unknown[] = [];
                const select = jest.fn().mockReturnValue(
                    createLimitedSelectChain(
                        [
                            {
                                id: 1,
                                channelId: 'ch',
                                start: '2026-06-29T20:00:00Z',
                                stop: '2026-06-29T22:00:00Z',
                                title: 'Now',
                                description: null,
                                category: null,
                                iconUrl: null,
                                rating: null,
                                episodeNum: null,
                                sourceUrl: 'https://example.com/guide.xml',
                            },
                        ],
                        whereCalls
                    )
                );
                getDatabase.mockResolvedValue({ select });

                await expect(
                    service.getCurrentProgramsBatch(['ch'], {
                        sourceUrls: ['https://example.com/guide.xml'],
                        nowMs,
                    })
                ).resolves.toEqual({
                    ch: expect.objectContaining({ title: 'Now' }),
                });

                const flattened = whereCalls.map((condition) =>
                    flattenSql(condition)
                );
                expect(
                    flattened.some((condition) =>
                        condition.includes('2026-06-29T21:00:00.000Z')
                    )
                ).toBe(true);
            }
        } finally {
            jest.useRealTimers();
        }
    });

    it('falls back to an unscoped current-programme lookup when programmes are tagged with an out-of-scope source', async () => {
        const whereCalls: unknown[] = [];
        const currentProgram = {
            id: 10,
            channelId: '2265',
            start: '2026-06-29T23:25:00+03:00',
            stop: '2026-06-30T00:30:00+03:00',
            title: 'Podcast Now',
            description: null,
            category: null,
            iconUrl: null,
            rating: null,
            episodeNum: null,
            // Programmes tagged with epg.one, which is NOT in the active scope.
            sourceUrl: 'http://epg.one/epg.xml.gz',
        };
        const select = jest
            .fn()
            // 1 direct current (scoped) – no channel_id '360'
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            // 2 direct current (legacy)
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            // 3 candidate lookup – channel row '360' is in scope (its own source)
            .mockReturnValueOnce(
                createSelectChain(
                    [{ id: '2265', displayName: '360', iconUrl: null }],
                    whereCalls
                )
            )
            // 4 candidate current (scoped) – empty, programmes are out of scope
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            // 5 candidate current (legacy) – empty
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            // 6 candidate current (UNSCOPED fallback) – finds the programme
            .mockReturnValueOnce(
                createLimitedSelectChain([currentProgram], whereCalls)
            );

        getDatabase.mockResolvedValue({ select });

        const result = await service.getCurrentProgramsBatch(['360'], {
            sourceUrls: ['http://epg.it999.ru/epg2.xml'],
        });

        expect(result['360']?.title).toBe('Podcast Now');
        expect(select).toHaveBeenCalledTimes(6);
    });

    it('filters a Cyrillic channel by its folded name in SQLite', async () => {
        const sourceUrl = 'https://guide.example/cyrillic.xml';
        const name = 'Учебный канал';
        const whereCalls: unknown[] = [];
        const select = jest
            .fn()
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls)) // 1 direct current
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls)) // 2 legacy current
            .mockReturnValueOnce(
                createSelectChain(
                    [{ id: 'synthetic', displayName: name.toUpperCase(), iconUrl: null }],
                    whereCalls
                )
            ) // 3 candidate lookup
            .mockReturnValueOnce(
                createLimitedSelectChain(
                    [
                        {
                            id: 1,
                            channelId: 'synthetic',
                            start: '2026-06-29T23:10:00+03:00',
                            stop: '2026-06-30T00:50:00+03:00',
                            title: 'Синтетический выпуск',
                            description: null,
                            category: null,
                            iconUrl: null,
                            rating: null,
                            episodeNum: null,
                            sourceUrl,
                        },
                    ],
                    whereCalls
                )
            ); // 4 candidate current

        getDatabase.mockResolvedValue({ select });

        const result = await service.getCurrentProgramsBatch([name], {
            sourceUrls: [sourceUrl],
        });

        expect(result[name]?.title).toBe('Синтетический выпуск');
        expect(flattenSql(whereCalls[2])).toContain('epg_fold_channel_key');
        expect(flattenSql(whereCalls[2])).toContain(name.toLowerCase());
        expect(select).toHaveBeenCalledTimes(4);
    });

    it('returns empty metadata in one query when epg_channels is empty', async () => {
        const select = jest.fn(() => createSelectChain([], []));
        getDatabase.mockResolvedValue({ select });

        const ids = Array.from({ length: 600 }, (_, i) => `ch-${i}`);
        const result = await service.getChannelMetadata(ids);

        expect(select).toHaveBeenCalledTimes(1);
        expect(Object.keys(result)).toHaveLength(600);
        expect(result['ch-0']).toBeNull();
    });

    it('returns null current programs without chunked queries when epg_programs is empty', async () => {
        const select = jest.fn(() => ({
            from: jest.fn(() => ({
                limit: jest.fn().mockResolvedValue([]),
            })),
        }));
        getDatabase.mockResolvedValue({ select });

        const ids = Array.from({ length: 600 }, (_, i) => `ch-${i}`);
        const result = await service.getCurrentProgramsBatch(ids);

        expect(select).toHaveBeenCalledTimes(1);
        expect(Object.keys(result)).toHaveLength(600);
        expect(result['ch-0']).toBeNull();
    });

    it('uses a single scoped table scan without binding channel keys for large candidate batches', async () => {
        const whereCalls: unknown[] = [];
        const select = jest.fn(() =>
            createSelectChain(
                [
                    {
                        id: 'ch-0',
                        displayName: 'Channel Zero',
                        iconUrl: 'https://cdn.example.com/0.png',
                    },
                    {
                        id: 'guide-599',
                        displayName: 'CH-599',
                        iconUrl: 'https://cdn.example.com/599.png',
                    },
                    {
                        id: 'unrelated',
                        displayName: 'Unrelated',
                        iconUrl: null,
                    },
                ],
                whereCalls
            )
        );
        getDatabase.mockResolvedValue({ select });

        const ids = Array.from({ length: 600 }, (_, i) => `ch-${i}`);
        const result = await service.getChannelMetadata(ids);

        expect(select).toHaveBeenCalledTimes(1);
        expect(result['ch-0']?.id).toBe('ch-0');
        expect(result['ch-599']?.id).toBe('guide-599');
        expect(result['ch-1']).toBeNull();
    });

    it('restores chunked candidate queries when IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH=1', async () => {
        const previous = process.env['IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH'];
        process.env['IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH'] = '1';
        try {
            const select = jest.fn(() => createSelectChain([], []));
            getDatabase.mockResolvedValue({ select });

            const ids = Array.from({ length: 600 }, (_, i) => `ch-${i}`);
            await service.getChannelMetadata(ids);

            // 600 unique keys → ceil(600 / 500) = 2 chunked queries.
            expect(select).toHaveBeenCalledTimes(2);
        } finally {
            if (previous === undefined) {
                delete process.env['IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH'];
            } else {
                process.env['IPTVNATOR_DISABLE_EPG_BATCH_FAST_PATH'] = previous;
            }
        }
    });

    /** Records the LIMIT (= channel ids bound) of each current-programme query. */
    function recordCurrentProgramQueries(): number[] {
        const programLimits: number[] = [];
        const select = jest.fn(() => {
            const chain: Record<string, jest.Mock> = {};
            chain.groupBy = jest.fn(() => chain);
            chain.limit = jest.fn((count: number) => {
                programLimits.push(count);
                return Promise.resolve([]);
            });
            // Candidate lookups await where() directly; programme queries
            // continue with groupBy().limit(); presence probes call from().limit(1).
            const where = jest.fn(() =>
                Object.assign(Promise.resolve([]), chain)
            );
            return {
                from: jest.fn(() => ({
                    leftJoin: jest.fn().mockReturnThis(),
                    where,
                    limit: jest.fn().mockResolvedValue([{ id: 1 }]),
                })),
            };
        });
        getDatabase.mockResolvedValue({ select });
        return programLimits;
    }

    // GROUP BY picks a channel's row by query plan when sources overlap, so a
    // request that fits one statement must not be split. Each query binds the
    // ids, six time bounds and the LIMIT, plus source scope where used. An
    // unscoped query binds the ids separately for each timestamp range.
    it.each([
        {
            name: 'unscoped ids at the limit',
            idCount: 10_919,
            sourceUrls: [] as string[],
            expected: [10_919],
        },
        {
            name: 'scoped and legacy queries with two source URLs',
            idCount: 32_757,
            sourceUrls: [
                'https://a.example.com/epg.xml',
                'https://b.example.com/epg.xml',
            ],
            expected: [32_757, 32_757],
        },
    ])(
        'keeps one current-programme statement for $name',
        async ({ idCount, sourceUrls, expected }) => {
            const programLimits = recordCurrentProgramQueries();
            const ids = Array.from({ length: idCount }, (_, i) => `ch-${i}`);

            await service.getCurrentProgramsBatch(ids, { sourceUrls });

            expect(programLimits).toEqual(expected);
        }
    );

    it('splits current-programme ids past the SQLite variable limit', async () => {
        // A single `IN (…)` over every playlist channel failed with "too many
        // SQL variables" past 32766 ids, and the batch came back empty.
        const programLimits = recordCurrentProgramQueries();
        const ids = Array.from({ length: 40_000 }, (_, i) => `ch-${i}`);

        const result = await service.getCurrentProgramsBatch(ids);

        expect(programLimits).toEqual([10_919, 10_919, 10_919, 7_243]);
        expect(Object.keys(result)).toHaveLength(40_000);
    });

    it('seeks scoped current programmes by both source and channel', async () => {
        const conditions: unknown[] = [];
        const channelIds = ['guide-a', 'guide-b'];
        const programmes = channelIds.map((channelId) => ({
            channelId,
            start: '2026-06-21T11:30:00.000Z',
            stop: '2026-06-21T12:30:00.000Z',
            title: 'Synthetic programme',
        }));
        const select = jest
            .fn()
            .mockReturnValue(createLimitedSelectChain(programmes, conditions));
        getDatabase.mockResolvedValue({ select });
        await service.getCurrentProgramsBatch(channelIds, {
            sourceUrls: ['https://guide.example.com/guide.xml'],
            nowMs: Date.parse('2026-06-21T12:00:00Z'),
        });
        const where = new SQLiteSyncDialect().sqlToQuery(conditions[0] as SQL);
        const sqlite = new Database(':memory:');
        try {
            registerEpgTimestampFunction(sqlite);
            sqlite.exec(`
                CREATE TABLE epg_programs (source_url TEXT, channel_id TEXT, start TEXT, stop TEXT, title TEXT);
                CREATE INDEX idx_epg_programs_source_time_range ON epg_programs(source_url, channel_id, start, stop);
            `);
            const plan = sqlite
                .prepare(
                    `EXPLAIN QUERY PLAN SELECT * FROM epg_programs WHERE ${where.sql} GROUP BY channel_id LIMIT 2`
                )
                .all(...where.params) as { detail: string }[];
            expect(plan.map(({ detail }) => detail)).toEqual(
                expect.arrayContaining([
                    expect.stringContaining(
                        'idx_epg_programs_source_time_range (source_url=? AND channel_id=?)'
                    ),
                ])
            );
        } finally {
            sqlite.close();
        }
    });

    it('scopes channel metadata by program source ownership for shared channels', async () => {
        const whereCalls: unknown[] = [];
        const select = jest.fn(() => createSelectChain([], whereCalls));

        getDatabase.mockResolvedValue({ select });

        await service.getChannelMetadata(['Shared Channel'], {
            sourceUrls: ['https://second.example.com/guide.xml'],
        });

        const metadataScopeSql = whereCalls.map((condition) =>
            flattenSql(condition)
        );

        expect(
            metadataScopeSql.some(
                (condition) =>
                    condition.includes('EXISTS') &&
                    condition.includes('channel_id') &&
                    condition.includes('source_url')
            )
        ).toBe(true);
    });

    it('resolves a manual mapping saved under any stream sharing the epg_channel_id via a single join', async () => {
        const whereCalls: unknown[] = [];
        const joinLimit = jest
            .fn()
            .mockResolvedValue([{ epgChannelId: 'SAMPLE.MAPPED' }]);
        let innerJoinCount = 0;
        const joinChain: Record<string, jest.Mock> = {};
        joinChain.innerJoin = jest.fn(() => {
            innerJoinCount += 1;
            return joinChain;
        });
        joinChain.where = jest.fn((condition: unknown) => {
            whereCalls.push(condition);
            return { orderBy: jest.fn(() => ({ limit: joinLimit })) };
        });

        // Program lookup for the resolved (mapped) channel id.
        const programRow = {
            id: 1,
            channelId: 'SAMPLE.MAPPED',
            start: '2026-06-21T17:00:00.000Z',
            stop: '2026-06-21T18:00:00.000Z',
            title: 'Mapped Programme',
            description: null,
            category: null,
            iconUrl: null,
            rating: null,
            episodeNum: null,
            sourceUrl: null,
        };

        const select = jest
            .fn()
            // getMapping direct lookup — miss.
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            // getMapping Xtream fallback — single join across content /
            // categories / mappings, no arbitrary candidate cap.
            .mockReturnValueOnce({ from: jest.fn(() => joinChain) })
            .mockImplementationOnce((fields) =>
                new QueryBuilder().select(fields)
            )
            // selectChannelPrograms for the mapped id: upcoming, then past.
            .mockReturnValueOnce(createProgramChain([programRow]))
            .mockReturnValueOnce(createProgramChain([]));

        getDatabase.mockResolvedValue({ select });

        const result = await service.getChannelPrograms('provider.epg.id');

        expect(innerJoinCount).toBe(2);
        expect(joinLimit).toHaveBeenCalledWith(1);
        expect(result).toHaveLength(1);
        expect(result[0].title).toBe('Mapped Programme');
    });

    it('collapses duplicate programme slots from multiple sources in an unscoped lookup', async () => {
        const whereCalls: unknown[] = [];
        const dupRow = {
            id: 1,
            channelId: 'sample.guide.one',
            start: '2026-06-21T20:00:00.000Z',
            stop: '2026-06-21T21:00:00.000Z',
            title: 'News',
            description: null,
            category: null,
            iconUrl: null,
            rating: null,
            episodeNum: null,
        };
        const select = jest
            .fn()
            // getMapping direct + Xtream fallback — both miss.
            .mockReturnValueOnce(createLimitedSelectChain([], whereCalls))
            .mockReturnValueOnce({
                from: jest.fn(() => ({
                    innerJoin: jest.fn(function inner() {
                        return this;
                    }),
                    where: jest.fn(() => ({
                        orderBy: jest.fn(() => ({
                            limit: jest.fn().mockResolvedValue([]),
                        })),
                    })),
                })),
            })
            .mockImplementationOnce((fields) =>
                new QueryBuilder().select(fields)
            )
            // selectChannelPrograms — two sources, same channel/start/title.
            // The SQL GROUP BY would collapse these; the mock returns both to
            // prove the JS safety-net dedup also holds.
            .mockReturnValueOnce(
                createProgramChain([
                    { ...dupRow, sourceUrl: 'https://a.example/g.xml' },
                    { ...dupRow, id: 2, sourceUrl: 'https://b.example/g.xml' },
                ])
            )
            // The past half of the schedule window.
            .mockReturnValueOnce(createProgramChain([]));

        getDatabase.mockResolvedValue({ select });

        const result = await service.getChannelPrograms('sample.guide.one');

        expect(result).toHaveLength(1);
        expect(result[0].title).toBe('News');
    });
});
