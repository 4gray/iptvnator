import type BetterSqlite3 from 'better-sqlite3';
import {
    type ChannelCoverageWindow,
    EpgImportStaging,
} from './epg-import-staging';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';

function createStagingDatabaseMock() {
    const tables: Record<string, Array<{ sequence: number; payload: string }>> =
        {
            epg_import_channels: [],
            epg_import_programmes: [],
        };
    let nextSequence = 1;

    const db = {
        pragma: jest.fn(),
        exec: jest.fn(),
        prepare: jest.fn((sql: string) => {
            const insertMatch = /INSERT INTO (\w+)/.exec(sql);
            if (insertMatch) {
                const table = insertMatch[1];
                return {
                    run: jest.fn((payload: string) => {
                        tables[table].push({
                            sequence: nextSequence++,
                            payload,
                        });
                    }),
                };
            }
            const selectMatch = /FROM (\w+)/.exec(sql);
            if (selectMatch) {
                const table = selectMatch[1];
                return {
                    all: jest.fn((afterSequence: number, limit: number) =>
                        tables[table]
                            .filter((row) => row.sequence > afterSequence)
                            .slice(0, limit)
                    ),
                };
            }
            return { run: jest.fn(), all: jest.fn(() => []) };
        }),
        transaction: jest.fn((fn: (...args: unknown[]) => void) => {
            return (...args: unknown[]) => fn(...args);
        }),
    };

    return db as unknown as BetterSqlite3.Database;
}

function makeProgram(
    index: number,
    overrides: Partial<Pick<ParsedProgram, 'channel' | 'start' | 'stop'>> = {}
): ParsedProgram {
    return {
        channel: overrides.channel ?? 'ch-1',
        start: overrides.start ?? '2026-11-29T00:00:00Z',
        stop: overrides.stop ?? '2026-11-29T01:00:00Z',
        title: [{ lang: '', value: `Show ${index}` }],
        desc: [],
        category: [],
        date: '',
        icon: [],
        rating: [],
        episodeNum: [],
    };
}

describe('EpgImportStaging', () => {
    it('commits staged channels and programmes and emits commit progress every 10,000 programmes', () => {
        const db = createStagingDatabaseMock();
        const appliedChannels: Array<{
            count: number;
            clear: boolean;
        }> = [];
        let appliedProgramCount = 0;

        const staging = new EpgImportStaging(
            db,
            (rows, clear) => {
                appliedChannels.push({ count: rows.length, clear });
            },
            (rows) => {
                appliedProgramCount += rows.length;
            }
        );

        const channels: ParsedChannel[] = Array.from({ length: 120 }, (_, i) => ({
            id: `ch-${i}`,
            displayName: [{ lang: '', value: `Channel ${i}` }],
            icon: [],
            url: [],
        }));
        staging.insertChannels(channels);

        const batch = Array.from({ length: 1000 }, (_, i) => makeProgram(i));
        for (let i = 0; i < 21; i++) {
            staging.insertPrograms(batch);
        }

        const heartbeats: number[] = [];
        staging.commit((committed) => {
            heartbeats.push(committed);
        });

        expect(appliedChannels).toEqual([
            { count: 100, clear: true },
            { count: 20, clear: false },
        ]);
        expect(appliedProgramCount).toBe(21_000);
        expect(heartbeats).toEqual([10_000, 20_000]);

        expect(() => staging.commit()).toThrow(
            'EPG import has already committed'
        );
        expect(() => staging.insertChannels([])).toThrow(
            'EPG import has already committed'
        );
        expect(() => staging.insertPrograms([])).toThrow(
            'EPG import has already committed'
        );
    });

    it('aborts commit before SQLite publication when cancel hooks reject', () => {
        const db = createStagingDatabaseMock();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined
        );
        staging.insertChannels([
            {
                id: 'ch-1',
                displayName: [{ lang: '', value: 'Channel 1' }],
                icon: [],
                url: [],
            },
        ]);
        staging.insertPrograms([makeProgram(1)]);

        expect(() =>
            staging.commit(undefined, { shouldAbort: () => true })
        ).toThrow('EPG import cancelled');

        let abortOnProgram = false;
        expect(() =>
            staging.commit(undefined, {
                shouldAbort: () => {
                    const should = abortOnProgram;
                    abortOnProgram = true;
                    return should;
                },
            })
        ).toThrow('EPG import cancelled');

        expect(() =>
            staging.commit(undefined, { onBeforeCommit: () => false })
        ).toThrow('EPG import cancelled');
    });

    it('merges contiguous programmes and invokes clearChannelWindows between channel and programme phases', () => {
        const db = createStagingDatabaseMock();
        const phases: string[] = [];
        const recordedWindows = new Map<
            string,
            readonly ChannelCoverageWindow[]
        >();
        const staging = new EpgImportStaging(
            db,
            () => {
                phases.push('channels');
            },
            () => {
                phases.push('programmes');
            },
            (channelId, windows) => {
                phases.push(`clear:${channelId}`);
                recordedWindows.set(channelId, windows);
            }
        );

        staging.insertChannels([
            {
                id: 'ch-1',
                displayName: [{ lang: '', value: 'Channel 1' }],
                icon: [],
                url: [],
            },
        ]);
        staging.insertPrograms([
            makeProgram(1, {
                start: '2026-12-05T16:00:00Z',
                stop: '2026-12-05T18:00:00Z',
            }),
            makeProgram(2, {
                start: '2026-12-05T18:00:00.000Z',
                stop: '2026-12-06T12:00:00.000Z',
            }),
        ]);

        staging.commit();

        expect(phases).toEqual(['channels', 'clear:ch-1', 'programmes']);
        expect(recordedWindows.get('ch-1')).toEqual([
            {
                start: '2026-12-05T16:00:00.000Z',
                stop: '2026-12-06T12:00:00.000Z',
            },
        ]);
    });

    it('merges out-of-order islands within 24h while keeping >24h sparse gaps disjoint', () => {
        const db = createStagingDatabaseMock();
        const recordedWindows = new Map<
            string,
            readonly ChannelCoverageWindow[]
        >();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            (channelId, windows) => {
                recordedWindows.set(channelId, windows);
            }
        );

        staging.insertPrograms([
            makeProgram(1, {
                channel: 'ch-gap',
                start: '2026-12-01T00:00:00Z',
                stop: '2026-12-01T02:00:00Z',
            }),
            makeProgram(2, {
                channel: 'ch-gap',
                start: '2026-12-05T00:00:00Z',
                stop: '2026-12-05T02:00:00Z',
            }),
            makeProgram(3, {
                channel: 'ch-bridge',
                start: '2026-12-01T00:00:00Z',
                stop: '2026-12-01T02:00:00Z',
            }),
            makeProgram(4, {
                channel: 'ch-bridge',
                start: '2026-12-02T12:00:00Z',
                stop: '2026-12-02T14:00:00Z',
            }),
            // Out-of-order bridge within 24h of both sides
            makeProgram(5, {
                channel: 'ch-bridge',
                start: '2026-12-01T18:00:00Z',
                stop: '2026-12-01T20:00:00Z',
            }),
        ]);

        staging.commit();

        expect(recordedWindows.get('ch-gap')).toEqual([
            {
                start: '2026-12-01T00:00:00.000Z',
                stop: '2026-12-01T02:00:00.000Z',
            },
            {
                start: '2026-12-05T00:00:00.000Z',
                stop: '2026-12-05T02:00:00.000Z',
            },
        ]);
        expect(recordedWindows.get('ch-bridge')).toEqual([
            {
                start: '2026-12-01T00:00:00.000Z',
                stop: '2026-12-02T14:00:00.000Z',
            },
        ]);
    });

    it('ignores invalid coverage rows and passes only valid channel windows to clearChannelWindows', () => {
        const db = createStagingDatabaseMock();
        const recordedWindows = new Map<
            string,
            readonly ChannelCoverageWindow[]
        >();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            (channelId, windows) => {
                recordedWindows.set(channelId, windows);
            }
        );

        staging.insertChannels([
            {
                id: 'ch-ok',
                displayName: [{ lang: '', value: 'Channel OK' }],
                icon: [],
                url: [],
            },
        ]);
        staging.insertPrograms([
            makeProgram(1, { channel: '' }),
            makeProgram(2, { channel: 'ch-bad', start: '', stop: '' }),
            makeProgram(3, {
                channel: 'ch-bad',
                start: 'not-a-date',
                stop: '2026-12-01T02:00:00Z',
            }),
            makeProgram(4, {
                channel: 'ch-bad',
                start: '2026-12-01T02:00:00Z',
                stop: '2026-12-01T02:00:00Z',
            }),
            makeProgram(5, {
                channel: 'ch-bad',
                start: '2026-12-01T03:00:00Z',
                stop: '2026-12-01T02:00:00Z',
            }),
            makeProgram(6, {
                channel: 'ch-ok',
                start: '2026-12-01T00:00:00Z',
                stop: '2026-12-01T01:00:00Z',
            }),
        ]);

        staging.commit();

        expect(Array.from(recordedWindows.keys())).toEqual(['ch-ok']);
        expect(recordedWindows.get('ch-ok')).toEqual([
            {
                start: '2026-12-01T00:00:00.000Z',
                stop: '2026-12-01T01:00:00.000Z',
            },
        ]);
    });

    it('aborts clearChannelWindows when cancelled', () => {
        const db = createStagingDatabaseMock();
        const recordedWindows = new Map<
            string,
            readonly ChannelCoverageWindow[]
        >();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            (channelId, windows) => {
                recordedWindows.set(channelId, windows);
            }
        );

        staging.insertChannels([
            {
                id: 'ch-ok',
                displayName: [{ lang: '', value: 'Channel OK' }],
                icon: [],
                url: [],
            },
        ]);
        staging.insertPrograms([
            makeProgram(1, {
                channel: 'ch-ok',
                start: '2026-12-01T00:00:00Z',
                stop: '2026-12-01T01:00:00Z',
            }),
        ]);

        let abortOnClear = false;
        expect(() =>
            staging.commit(undefined, {
                shouldAbort: () => {
                    const abort = abortOnClear;
                    abortOnClear = true;
                    return abort;
                },
            })
        ).toThrow('EPG import cancelled');
        expect(recordedWindows.size).toBe(0);
    });
});
