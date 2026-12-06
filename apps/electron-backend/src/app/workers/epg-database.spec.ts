import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type BetterSqlite3 from 'better-sqlite3';
import {
    EpgDatabase,
    EpgDatabaseClearOperation,
    EpgDatabaseSourceClearOperation,
} from './epg-database';
import type { ParsedChannel } from './epg-streaming-parser';
import type { EpgCoverageReplacementResult } from './test-stubs/epg-coverage-replacement-scenario';
import type { EpgDualIndexLockResult } from './test-stubs/epg-dual-index-lock-scenario';

function createDatabaseMock(exec: jest.Mock) {
    const database = {
        close: jest.fn(),
        exec,
        pragma: jest.fn(),
    };
    const Database = jest.fn(() => database) as unknown as typeof BetterSqlite3;

    return { Database, database };
}

function normalizeSql(sql: unknown): string {
    return String(sql).replace(/\s+/g, ' ').trim();
}

function createEpgDatabaseMock(
    options: {
        /** Result of the sqlite_master index-existence probe. */
        dedupIndexExists?: boolean;
        /** Make the CREATE UNIQUE INDEX statement throw on run(). */
        failIndexCreation?: boolean;
        /** Make the legacy index sqlite_master probe throw on get(). */
        failLegacyProbe?: boolean;
        /** Simulate being inside an active outer SQLite transaction. */
        inTransaction?: boolean;
    } = {}
) {
    const statements = new Map<string, jest.Mock>();
    const prepare = jest.fn((statement: string) => {
        const normalized = normalizeSql(statement);
        const run = jest.fn(() => {
            if (
                options.failIndexCreation &&
                normalized.startsWith('CREATE UNIQUE INDEX')
            ) {
                throw new Error('UNIQUE constraint failed');
            }
        });
        const get = jest.fn(() => {
            if (
                options.failLegacyProbe &&
                normalized.includes("name = 'idx_epg_programs_dedup'")
            ) {
                throw new Error('sqlite_master unavailable');
            }
            return options.dedupIndexExists ? { 1: 1 } : undefined;
        });
        statements.set(normalized, run);
        return { run, get };
    });
    const transaction = jest.fn((callback: (rows: unknown[]) => void) => {
        return (rows: unknown[]) => callback(rows);
    });
    const database = {
        close: jest.fn(),
        inTransaction: options.inTransaction ?? false,
        pragma: jest.fn(),
        prepare,
        transaction,
    };
    const Database = jest.fn(() => database) as unknown as typeof BetterSqlite3;

    return { Database, database, statements };
}

describe('EpgDatabase', () => {
    it('refreshes a source selectively, keeping the recent past-programme archive', () => {
        const sourceUrl = 'https://example.com/playlist-guide.xml';
        const { Database, database, statements } = createEpgDatabaseMock();
        const epgDb = new EpgDatabase(Database);

        const channels: ParsedChannel[] = [
            {
                id: 'shared.channel',
                displayName: [{ lang: '', value: 'Shared Channel' }],
                icon: [],
                url: [],
            },
        ];

        epgDb.insertChannels(channels, sourceUrl, true);

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const deleteTodayAndFutureSql = normalizeSql(`
            DELETE FROM epg_programs
            WHERE source_url = ?
              AND (start >= date('now') OR start < date('now', '-7 days'))
        `);
        const deleteOrphanChannelsSql = normalizeSql(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);

        expect(preparedSql).toContain(deleteTodayAndFutureSql);
        expect(preparedSql).toContain(deleteOrphanChannelsSql);
        // A refresh must not wipe the whole source: the last 7 days of
        // programmes stay behind so catch-up remains browsable (#1138),
        // and other sources' shared channels must not cascade away.
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_programs WHERE source_url = ?'
        );
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_channels WHERE source_url = ?'
        );
        expect(statements.get(deleteTodayAndFutureSql)).toHaveBeenCalledWith(
            sourceUrl
        );
        expect(statements.get(deleteOrphanChannelsSql)).toHaveBeenCalledWith(
            sourceUrl
        );
    });

    it('does not overwrite a shared channel source URL when another EPG source reuses the same channel ID', () => {
        const { Database, database } = createEpgDatabaseMock();

        new EpgDatabase(Database);

        const insertChannelSql = database.prepare.mock.calls
            .map(([sql]) => normalizeSql(sql))
            .find((sql) => sql.startsWith('INSERT INTO epg_channels'));

        expect(insertChannelSql).toBeDefined();
        expect(insertChannelSql).not.toContain(
            'source_url = excluded.source_url'
        );
    });

    it('removes pre-existing duplicate programs before creating the dedup index', () => {
        const { Database, database, statements } = createEpgDatabaseMock();

        new EpgDatabase(Database);

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const dedupDeleteSql = preparedSql.find((sql) =>
            sql.startsWith('DELETE FROM epg_programs WHERE id NOT IN')
        );
        const createIndexSql = preparedSql.find((sql) =>
            sql.startsWith('CREATE UNIQUE INDEX idx_epg_programs_dedup_v2')
        );
        const dropOldIndexSql = preparedSql.find((sql) =>
            sql.startsWith('DROP INDEX IF EXISTS idx_epg_programs_dedup')
        );

        expect(dedupDeleteSql).toBeDefined();
        expect(createIndexSql).toBeDefined();
        expect(dropOldIndexSql).toBeDefined();
        expect(statements.get(dedupDeleteSql!)).toHaveBeenCalled();
        expect(statements.get(createIndexSql!)).toHaveBeenCalled();
        expect(statements.get(dropOldIndexSql!)).toHaveBeenCalled();

        // The dedup key and index are source-aware so programmes imported
        // from different EPG sources are not collapsed.
        expect(dedupDeleteSql).toContain(
            'GROUP BY channel_id, start, title, source_url'
        );
        expect(createIndexSql).toContain(
            'epg_programs(channel_id, start, title, source_url)'
        );

        const insertProgramSql = preparedSql.find((sql) =>
            sql.startsWith('INSERT INTO epg_programs')
        );
        expect(insertProgramSql).toContain(
            'ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET'
        );
        expect(insertProgramSql).toContain('WHERE stop IS NOT excluded.stop');
        expect(insertProgramSql).not.toContain(
            'source_url = excluded.source_url'
        );
    });

    it('skips the dedup pass when the index already exists', () => {
        const { Database, database } = createEpgDatabaseMock({
            dedupIndexExists: true,
        });

        new EpgDatabase(Database);

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        expect(
            preparedSql.some((sql) =>
                sql.startsWith('DELETE FROM epg_programs WHERE id NOT IN')
            )
        ).toBe(false);
        expect(
            preparedSql.some((sql) => sql.startsWith('CREATE UNIQUE INDEX'))
        ).toBe(false);

        const insertProgramSql = preparedSql.find((sql) =>
            sql.startsWith('INSERT INTO epg_programs')
        );
        expect(insertProgramSql).toContain(
            'ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET'
        );
    });

    it('defers dropping a leftover legacy source-blind dedup index until publication when _v2 already exists', () => {
        const { Database, database, statements } = createEpgDatabaseMock({
            dedupIndexExists: true,
        });

        const epgDb = new EpgDatabase(Database);

        // Opening the database must not run DROP INDEX while another writer
        // could be holding the SQLite lock before XMLTV download begins.
        const preparedBeforePublish = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        expect(
            preparedBeforePublish.some((sql) =>
                sql.startsWith('DROP INDEX IF EXISTS idx_epg_programs_dedup')
            )
        ).toBe(false);

        epgDb.insertChannels(
            [
                {
                    id: 'ch-1',
                    displayName: [{ lang: '', value: 'Channel 1' }],
                    icon: [],
                    url: [],
                },
            ],
            'https://example.com/guide.xml',
            true
        );

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const dropOldIndexSql = preparedSql.find((sql) =>
            sql.startsWith('DROP INDEX IF EXISTS idx_epg_programs_dedup')
        );
        expect(dropOldIndexSql).toBeDefined();
        if (dropOldIndexSql) {
            expect(statements.get(dropOldIndexSql)).toHaveBeenCalled();
        }
    });

    it('skips WAL cache tuning pragmas when IPTVNATOR_DISABLE_EPG_WAL_TUNING=1', () => {
        const previous = process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'];
        process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] = '1';
        try {
            const { Database, database } = createEpgDatabaseMock({
                dedupIndexExists: true,
            });
            new EpgDatabase(Database);
            const pragmas = database.pragma.mock.calls.map(([sql]) =>
                String(sql)
            );
            expect(pragmas).not.toContain('synchronous = NORMAL');
            expect(pragmas).not.toContain('cache_size = -64000');
            expect(pragmas).not.toContain('mmap_size = 268435456');
        } finally {
            if (previous === undefined) {
                delete process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'];
            } else {
                process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] = previous;
            }
        }
    });

    it('falls back to plain inserts when index creation fails', () => {
        const { Database, database } = createEpgDatabaseMock({
            failIndexCreation: true,
        });

        expect(() => new EpgDatabase(Database)).not.toThrow();

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const insertProgramSql = preparedSql.find((sql) =>
            sql.startsWith('INSERT INTO epg_programs')
        );
        expect(insertProgramSql).toBeDefined();
        expect(insertProgramSql).not.toContain('ON CONFLICT');
    });

    it('keeps _v2 upsert readiness when legacy dedup index cleanup hits a SQLite writer lock and drops it on commit', () => {
        const moduleUrl = pathToFileURL(
            resolve(__dirname, 'test-stubs/epg-dual-index-lock-scenario.ts')
        ).href;
        const script = `const { runEpgDualIndexLockScenario } = await import(${JSON.stringify(moduleUrl)});
            const result = runEpgDualIndexLockScenario();
            process.stdout.write('RESULT:' + JSON.stringify(result));`;
        const output = execFileSync(
            createRequire(__filename)('electron'),
            ['--input-type=module', '--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: 30000,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        );
        const resultLine = output
            .split('\n')
            .find((line) => line.startsWith('RESULT:'));
        expect(resultLine).toBeDefined();
        const result = JSON.parse(
            resultLine ? resultLine.slice('RESULT:'.length) : '{}'
        ) as EpgDualIndexLockResult;

        expect(result.openMs).toBeLessThan(2000);
        expect(result.legacyIndexPresentAfterCommit).toBe(false);
        expect(result.rows).toEqual([
            {
                source_url: 'https://source-a.example/epg.xml',
                description: 'Updated desc',
            },
            {
                source_url: 'https://source-b.example/epg.xml',
                description: 'Source B desc',
            },
        ]);
    }, 30000);

    it('skips nested savepoint transactions when insertChannels and insertPrograms run inside an outer transaction', () => {
        const { Database, database, statements } = createEpgDatabaseMock({
            dedupIndexExists: true,
            inTransaction: true,
        });
        const epgDb = new EpgDatabase(Database);

        epgDb.insertChannels(
            [
                {
                    id: 'ch-1',
                    displayName: [{ lang: '', value: 'Channel 1' }],
                    icon: [],
                    url: [],
                },
            ],
            'https://example.com/guide.xml',
            true
        );

        const inserted = epgDb.insertPrograms(
            [
                {
                    channel: 'ch-1',
                    start: '2026-11-29T00:00:00Z',
                    stop: '2026-11-29T01:00:00Z',
                    title: [{ lang: '', value: 'News' }],
                    desc: [],
                    category: [],
                    date: '',
                    icon: [],
                    rating: [],
                    episodeNum: [],
                },
            ],
            'https://example.com/guide.xml',
            true
        );

        expect(inserted).toBe(1);
        expect(database.transaction).not.toHaveBeenCalled();
        const dropSql = database.prepare.mock.calls
            .map(([sql]) => normalizeSql(sql))
            .find((sql) =>
                sql.startsWith('DROP INDEX IF EXISTS idx_epg_programs_dedup')
            );
        expect(dropSql).toBeDefined();
        if (dropSql) {
            expect(statements.get(dropSql)).toHaveBeenCalledTimes(1);
        }
    });

    it('keeps _v2 upsert mode when probing sqlite_master for the legacy index throws', () => {
        const { Database, database } = createEpgDatabaseMock({
            dedupIndexExists: true,
            failLegacyProbe: true,
        });

        expect(() => new EpgDatabase(Database)).not.toThrow();

        const insertProgramSql = database.prepare.mock.calls
            .map(([sql]) => normalizeSql(sql))
            .find((sql) => sql.startsWith('INSERT INTO epg_programs'));
        expect(insertProgramSql).toContain(
            'ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET'
        );
    });

    it('clears covered windows only for known channels', () => {
        const sourceUrl = 'https://example.com/guide.xml';
        const { Database, database, statements } = createEpgDatabaseMock({
            dedupIndexExists: true,
        });
        const epgDb = new EpgDatabase(Database);

        epgDb.insertChannels(
            [
                {
                    id: 'ch-known',
                    displayName: [{ lang: '', value: 'Known' }],
                    icon: [],
                    url: [],
                },
            ],
            sourceUrl,
            true
        );

        const deleteWindowSql = normalizeSql(`
            DELETE FROM epg_programs
            WHERE source_url = ?
              AND channel_id = ?
              AND datetime(start) < datetime(?)
              AND datetime(stop) > datetime(?)
        `);
        const deleteWindowStmt = statements.get(deleteWindowSql);
        expect(deleteWindowStmt).toBeDefined();

        epgDb.clearCoveredChannelWindows(sourceUrl, 'ch-unknown', [
            { start: '2026-12-05T16:00:00.000Z', stop: '2026-12-06T00:00:00.000Z' },
        ]);
        expect(deleteWindowStmt).not.toHaveBeenCalled();

        epgDb.clearCoveredChannelWindows(sourceUrl, 'ch-known', [
            { start: '2026-12-05T16:00:00.000Z', stop: '2026-12-06T00:00:00.000Z' },
        ]);
        expect(deleteWindowStmt).toHaveBeenCalledWith(
            sourceUrl,
            'ch-known',
            '2026-12-06T00:00:00.000Z',
            '2026-12-05T16:00:00.000Z'
        );
        expect(database.transaction).toHaveBeenCalled();
    });

    it('replaces covered historical windows cleanly across real SQLite imports without breaking archives, gaps, or other sources', () => {
        const moduleUrl = pathToFileURL(
            resolve(__dirname, 'test-stubs/epg-coverage-replacement-scenario.ts')
        ).href;
        const script = `const { runEpgCoverageReplacementScenario } = await import(${JSON.stringify(moduleUrl)});
            const result = runEpgCoverageReplacementScenario();
            process.stdout.write('RESULT:' + JSON.stringify(result));`;
        const output = execFileSync(
            createRequire(__filename)('electron'),
            ['--input-type=module', '--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: 30000,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TZ: 'Europe/Madrid',
                    TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                },
            }
        );
        const resultLine = output
            .split('\n')
            .find((line) => line.startsWith('RESULT:'));
        expect(resultLine).toBeDefined();
        const result = JSON.parse(
            resultLine ? resultLine.slice('RESULT:'.length) : '{}'
        ) as EpgCoverageReplacementResult;

        expect(result.revisedOverlapCount).toBe(0);
        expect(result.revisedRows.map((row) => row.title)).toEqual([
            'Harbor Forecast',
            'Orchard Hour',
            'Midnight Workshop',
        ]);
        expect(result.forwardOnlyRows.map((row) => row.title)).toEqual([
            'Previous Day Finale',
            'Morning Preview',
        ]);
        expect(result.zoneLessRows.map((row) => row.title)).toEqual([
            'Earlier Slot',
            'Corrected Slot',
        ]);
        expect(result.sparseRows.map((row) => row.title)).toEqual([
            'Day5 Revised',
            'Day3 Cached',
            'Day1 Cached',
            'Today Show',
        ]);
        expect(result.sourceBRows.map((row) => row.title)).toEqual([
            'Source B Show',
        ]);
        expect(result.orphanRows.map((row) => row.title)).toEqual([
            'Kept Archive',
        ]);
        expect(result.ftsIntegrityOk).toBe(true);
    }, 30000);
});

describe('EpgDatabaseClearOperation', () => {
    it('clears programs and channels in one transaction', () => {
        const exec = jest.fn();
        const { Database, database } = createDatabaseMock(exec);

        new EpgDatabaseClearOperation(Database).run();

        expect(database.pragma).toHaveBeenCalledWith('busy_timeout = 5000');
        expect(exec.mock.calls.map(([statement]) => statement)).toEqual([
            'BEGIN',
            'DELETE FROM epg_programs',
            'DELETE FROM epg_channel_sources',
            'DELETE FROM epg_channels',
            'COMMIT',
        ]);
    });

    it('rolls back when either delete fails', () => {
        const failure = new Error('database is busy');
        const exec = jest.fn((statement: string) => {
            if (statement === 'DELETE FROM epg_channels') {
                throw failure;
            }
        });
        const { Database } = createDatabaseMock(exec);

        expect(() => new EpgDatabaseClearOperation(Database).run()).toThrow(
            failure
        );
        expect(exec.mock.calls.map(([statement]) => statement)).toEqual([
            'BEGIN',
            'DELETE FROM epg_programs',
            'DELETE FROM epg_channel_sources',
            'DELETE FROM epg_channels',
            'ROLLBACK',
        ]);
    });
});

describe('EpgDatabaseSourceClearOperation', () => {
    it('clears programs for one source and prunes only orphan channels from that source', () => {
        const sourceUrl = 'https://playlist.example.com/guide.xml';
        const { Database, database, statements } = createEpgDatabaseMock();

        new EpgDatabaseSourceClearOperation(Database).run(sourceUrl);

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const deleteProgramsSql =
            'DELETE FROM epg_programs WHERE source_url = ?';
        const deleteOrphanChannelsSql = normalizeSql(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);

        expect(preparedSql).toContain(deleteProgramsSql);
        expect(preparedSql).toContain(deleteOrphanChannelsSql);
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_channels WHERE source_url = ?'
        );
        expect(statements.get(deleteProgramsSql)).toHaveBeenCalledWith(
            sourceUrl
        );
        expect(statements.get(deleteOrphanChannelsSql)).toHaveBeenCalledWith(
            sourceUrl
        );
    });
});
