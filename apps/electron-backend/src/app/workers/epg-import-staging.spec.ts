import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { EpgDatabase } from './epg-database';
import { EpgImportStaging } from './epg-import-staging';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';

function createStagingDatabaseMock() {
    const tables: Record<
        string,
        Array<{ sequence: number; payload: string }>
    > = {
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
                    run: jest.fn((row: string | { payload: string }) => {
                        tables[table].push({
                            sequence: nextSequence++,
                            payload:
                                typeof row === 'string' ? row : row.payload,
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
            return Object.assign(fn, { immediate: fn });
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
    it('publishes while serializing an intervening playlist write on a current WAL cache', () => {
        const directory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-wal-'));
        const env = jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_E2E_DATA_DIR: directory,
        });
        const path = getIptvnatorDatabasePath();
        const playlistDb = new BetterSqlite3(path, { timeout: 0 });
        const importDb = new BetterSqlite3(path);
        try {
            playlistDb.pragma('journal_mode = WAL');
            __databaseConnectionTestHooks.createTables(playlistDb);
            playlistDb.exec(`
                CREATE UNIQUE INDEX IF NOT EXISTS idx_epg_programs_dedup_v2
                    ON epg_programs(channel_id, start, title, source_url);
                INSERT INTO playlists (id, name, type)
                    VALUES ('synthetic', 'Original Playlist', 'm3u-text');
            `);
            expect(
                playlistDb
                    .prepare(
                        "SELECT 1 FROM sqlite_schema WHERE name = 'idx_epg_programs_dedup'"
                    )
                    .get()
            ).toBeUndefined();
            const rename = playlistDb.prepare(
                "UPDATE playlists SET name = ? WHERE id = 'synthetic'"
            );
            const prepare = importDb.prepare.bind(importDb);
            const dropLegacyIndex = prepare(
                'DROP INDEX IF EXISTS idx_epg_programs_dedup'
            );
            const runDrop = dropLegacyIndex.run.bind(dropLegacyIndex);
            let competingWrite: string | undefined;
            jest.spyOn(dropLegacyIndex, 'run').mockImplementation(() => {
                const result = runDrop();
                // This no-op DDL can establish a WAL read snapshot before the
                // import's first main-database write.
                try {
                    rename.run('Renamed During Publication');
                    competingWrite = 'committed';
                } catch (error) {
                    const code = (error as { code?: unknown } | null)?.code;
                    if (code !== 'SQLITE_BUSY') throw error;
                    competingWrite = code;
                }
                return result;
            });
            jest.spyOn(importDb, 'prepare').mockImplementation((sql) =>
                sql === dropLegacyIndex.source ? dropLegacyIndex : prepare(sql)
            );
            const openImportDb = jest.fn(
                () => importDb
            ) as unknown as typeof BetterSqlite3;
            const epg = new EpgDatabase(openImportDb);
            const staged = epg.createImport('https://guide.example/epg.xml');
            staged.insertChannels([
                { id: 'ch-1', displayName: [], icon: [], url: [] },
            ]);
            staged.insertPrograms([
                makeProgram(1, {
                    start: '2099-01-01T10:00:00Z',
                    stop: '2099-01-01T11:00:00Z',
                }),
            ]);
            expect(rename.run('Renamed While Staging').changes).toBe(1);

            staged.commit();

            expect(competingWrite).toBe('SQLITE_BUSY');
            expect(
                playlistDb
                    .prepare('SELECT title FROM epg_programs')
                    .pluck()
                    .all()
            ).toEqual(['Show 1']);
            expect(rename.run('Renamed After Publication').changes).toBe(1);
        } finally {
            importDb.close();
            playlistDb.close();
            env.restore();
            rmSync(directory, { recursive: true, force: true });
        }
    });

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
            },
            () => undefined
        );

        const channels: ParsedChannel[] = Array.from(
            { length: 120 },
            (_, i) => ({
                id: `ch-${i}`,
                displayName: [{ lang: '', value: `Channel ${i}` }],
                icon: [],
                url: [],
            })
        );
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

    it('clears covered rows after channel metadata and before inserting programmes', () => {
        const phases: string[] = [];
        const staging = new EpgImportStaging(
            createStagingDatabaseMock(),
            () => phases.push('channels'),
            () => phases.push('programmes'),
            () => phases.push('replacement')
        );
        staging.insertChannels([
            { id: 'ch-1', displayName: [], icon: [], url: [] },
        ]);
        staging.insertPrograms([makeProgram(1)]);

        staging.commit();

        expect(phases).toEqual(['channels', 'replacement', 'programmes']);
    });

    it('checks cancellation after channel metadata and before clearing covered rows', () => {
        const replace = jest.fn();
        let aborted = false;
        const staging = new EpgImportStaging(
            createStagingDatabaseMock(),
            () => {
                aborted = true;
            },
            () => undefined,
            replace
        );
        staging.insertChannels([
            { id: 'ch-1', displayName: [], icon: [], url: [] },
        ]);
        staging.insertPrograms([makeProgram(1)]);

        expect(() =>
            staging.commit(undefined, { shouldAbort: () => aborted })
        ).toThrow('EPG import cancelled');
        expect(replace).not.toHaveBeenCalled();
    });
});
