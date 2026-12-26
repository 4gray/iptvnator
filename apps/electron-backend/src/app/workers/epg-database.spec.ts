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
import { epgSqlTimestamp } from '@iptvnator/shared/database/epg-time';
import type { ParsedChannel } from '@iptvnator/shared/epg-parser';
import type { EpgArchiveRetentionResult } from './test-stubs/epg-archive-retention-scenario';
import type { EpgCoverageReplacementResult } from './test-stubs/epg-coverage-replacement-scenario';
import type { EpgDualIndexLockResult } from './test-stubs/epg-dual-index-lock-scenario';

function createDatabaseMock(exec: jest.Mock) {
    const database = {
        close: jest.fn(),
        inTransaction: true,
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
        /** Simulate being inside an active outer SQLite transaction. */
        inTransaction?: boolean;
    } = {}
) {
    const statements = new Map<string, jest.Mock>();
    const prepare = jest.fn((statement: string) => {
        const normalized = normalizeSql(statement);
        const run = jest.fn();
        const get = jest.fn(() =>
            statement.includes("type = 'index'") && options.dedupIndexExists
                ? { 1: 1 }
                : undefined
        );
        const all = jest.fn(() => []);
        const iterate = jest.fn(function* () {
            yield* [];
        });
        statements.set(normalized, run);
        return { run, get, all, iterate };
    });
    const transaction = jest.fn((callback: (rows: unknown[]) => void) => {
        return Object.assign(callback, { immediate: callback });
    });
    const database = {
        close: jest.fn(),
        inTransaction: options.inTransaction ?? false,
        function: jest.fn(),
        pragma: jest.fn(),
        prepare,
        transaction,
    };
    const Database = jest.fn(() => database) as unknown as typeof BetterSqlite3;

    return { Database, database, statements };
}

describe('EpgDatabase', () => {
    it('stores distinct nonempty display names and keeps the first as primary', () => {
        const sourceUrl = 'https://example.com/guide.xml';
        const { Database, database, statements } = createEpgDatabaseMock();
        const epgDb = new EpgDatabase(Database);
        epgDb.insertChannels(
            [
                {
                    id: 'aliases.channel',
                    displayName: [
                        { lang: '', value: 'Primary Name' },
                        { lang: 'es', value: 'Alias Name' },
                        { lang: 'en', value: 'Alias Name' },
                        { lang: '', value: '   ' },
                    ],
                    icon: [],
                    url: [],
                },
            ],
            sourceUrl
        );

        const primarySql = database.prepare.mock.calls
            .map(([sql]) => normalizeSql(sql))
            .find((sql) => sql.startsWith('INSERT INTO epg_channels'));
        const aliasSql =
            'INSERT OR IGNORE INTO epg_channel_names (channel_id, source_url, display_name) VALUES (?, ?, ?)';

        if (!primarySql)
            throw new Error('Primary channel insert was not prepared');
        expect(statements.get(primarySql)).toHaveBeenCalledWith(
            'aliases.channel',
            'Primary Name',
            null,
            null,
            sourceUrl
        );
        expect(statements.get(aliasSql)).toHaveBeenCalledTimes(2);
        expect(statements.get(aliasSql)).toHaveBeenNthCalledWith(
            1,
            'aliases.channel',
            sourceUrl,
            'Primary Name'
        );
        expect(statements.get(aliasSql)).toHaveBeenNthCalledWith(
            2,
            'aliases.channel',
            sourceUrl,
            'Alias Name'
        );
    });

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
        const startEpoch = epgSqlTimestamp(
            String.raw,
            'start',
            (timestamp) => `unixepoch(${timestamp}, 'subsec')`,
            'xmltv_legacy_epoch(start)'
        );
        const deleteExpiredProgrammesSql = normalizeSql(`
            DELETE FROM epg_programs
            WHERE source_url = @sourceUrl AND NOT COALESCE(${startEpoch} >= @archiveCutoff, 0)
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

        expect(preparedSql).toContain(deleteExpiredProgrammesSql);
        expect(preparedSql).toContain(deleteOrphanChannelsSql);
        // A refresh must not wipe the whole source: the fallback archive
        // window keeps recent programmes browsable (#1138), and other
        // sources' shared channels must not cascade away.
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_programs WHERE source_url = ?'
        );
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_channels WHERE source_url = ?'
        );
        expect(statements.get(deleteExpiredProgrammesSql)).toHaveBeenCalledWith(
            {
                sourceUrl,
                archiveCutoff: expect.any(Number),
            }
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

    it('leaves legacy rows and indexes untouched when opening the database', () => {
        const { Database, database } = createEpgDatabaseMock();

        new EpgDatabase(Database);

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        expect(
            preparedSql.some((sql) =>
                /(?:DROP INDEX|CREATE UNIQUE INDEX|DELETE FROM epg_programs WHERE id IN)/.test(
                    sql
                )
            )
        ).toBe(false);
    });

    it('skips the dedup pass when the index already exists', () => {
        const { Database, database } = createEpgDatabaseMock({
            dedupIndexExists: true,
        });

        new EpgDatabase(Database).insertPrograms(
            [],
            'https://guide.example.com/guide.xml'
        );

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        expect(
            preparedSql.some((sql) =>
                sql.startsWith('DELETE FROM epg_programs WHERE id IN')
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
        expect(insertProgramSql).toContain('stop IS NOT excluded.stop');
        expect(insertProgramSql).toContain("excluded.stop <> ''");
        expect(insertProgramSql).not.toContain(
            'source_url = excluded.source_url'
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

    it.each([
        ['0', 'cache_size = -8192', 'mmap_size = 0'],
        ['1', 'cache_size = -64000', 'mmap_size = 268435456'],
    ])(
        'sets the EPG writer memory budget with fast import disabled=%s',
        (disabled, cache, mapping) => {
            const env = jest.replaceProperty(process, 'env', {
                ...process.env,
                IPTVNATOR_DISABLE_EPG_FAST_IMPORT: disabled,
                IPTVNATOR_DISABLE_EPG_WAL_TUNING: '0',
            });
            try {
                const { Database, database } = createEpgDatabaseMock();
                new EpgDatabase(Database);
                expect(database.pragma).toHaveBeenCalledWith(cache);
                expect(database.pragma).toHaveBeenCalledWith(mapping);
            } finally {
                env.restore();
            }
        }
    );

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
            expect(
                pragmas.some((sql) => /^(cache|mmap)_size/.test(sql))
            ).toBe(false);
        } finally {
            if (previous === undefined) {
                delete process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'];
            } else {
                process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] = previous;
            }
        }
    });

    it('allows direct inserts before the staged import upgrades the index', () => {
        const { Database, database } = createEpgDatabaseMock();

        new EpgDatabase(Database).insertPrograms(
            [],
            'https://guide.example.com/guide.xml'
        );

        const preparedSql = database.prepare.mock.calls.map(([sql]) =>
            normalizeSql(sql)
        );
        const insertProgramSql = preparedSql.find((sql) =>
            sql.startsWith('INSERT INTO epg_programs')
        );
        expect(insertProgramSql).toBeDefined();
        expect(insertProgramSql).not.toContain('ON CONFLICT');
    });

    it.each([
        {
            withV2: true,
            holdWriterLock: true,
            setup: 'an existing index and a writer lock',
        },
        {
            withV2: false,
            holdWriterLock: true,
            setup: 'a legacy cache and a writer lock',
        },
        {
            withV2: false,
            holdWriterLock: false,
            setup: 'a legacy cache without a lock',
        },
    ])(
        'preserves uncovered programmes when importing with $setup',
        ({ withV2, holdWriterLock }) => {
            const moduleUrl = pathToFileURL(
                resolve(__dirname, 'test-stubs/epg-dual-index-lock-scenario.ts')
            ).href;
            const script = `const { runEpgDualIndexLockScenario } = await import(${JSON.stringify(moduleUrl)});
            const result = runEpgDualIndexLockScenario(${withV2}, ${holdWriterLock});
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

            expect(result.rowsAfterOpen).toBe(withV2 ? 1 : 3);
            if (holdWriterLock) expect(result.openMs).toBeLessThan(2000);
            expect(result.retainedStop).toBe(true);
            expect(result.legacyIndexPresentAfterCommit).toBe(false);
            expect(result.sourceIndexPresentAfterCommit).toBe(true);
            if (!withV2 && !holdWriterLock)
                expect(result.rollbackPreservedLegacy).toBe(true);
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
        },
        30000
    );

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

    it('keeps past programmes for each source archive window through a synthetic XMLTV refresh', () => {
        const moduleUrl = pathToFileURL(
            resolve(__dirname, 'test-stubs/epg-archive-retention-scenario.ts')
        ).href;
        const script = `import { mock } from 'node:test';
            mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-03T12:00:00Z') });
            const { runEpgArchiveRetentionScenario } = await import(${JSON.stringify(moduleUrl)});
            const result = runEpgArchiveRetentionScenario();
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
        ) as EpgArchiveRetentionResult;

        expect(result.xtreamTitles).toEqual(['archive:xtream:inside']);
        expect(result.m3uTitles).toEqual(['archive:m3u:inside']);
        expect(result.cappedTitles).toEqual(['archive:capped:inside']);
        expect(result.manualTitles).toEqual(['archive:manual:inside']);
        expect(result.defaultTitles).toEqual(['archive:fallback:inside']);
        expect(result.shortTitles).toEqual(['archive:short:inside']);
        expect(result.nameTitles).toEqual(['archive:name:inside']);
        expect(result.providerFallbackTitles).toEqual([
            'archive:providerFallback:inside',
        ]);
    }, 30000);

    it('replaces covered historical windows cleanly across real SQLite imports without breaking archives, gaps, or other sources', () => {
        const moduleUrl = pathToFileURL(
            resolve(
                __dirname,
                'test-stubs/epg-coverage-replacement-scenario.ts'
            )
        ).href;
        const script = `import { mock } from 'node:test';
            mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-03T12:00:00Z') });
            const { runEpgCoverageReplacementScenario } = await import(${JSON.stringify(moduleUrl)});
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
        expect(result.gapTitles).toEqual([
            ['Left Slot', 'Small Gap Archive', 'Right Slot'],
            ['Left Slot', 'Exact Gap Archive', 'Right Slot'],
            ['Left Slot', 'Long Gap Archive', 'Right Slot'],
            ['Left Slot', 'Same-Day Gap Archive', 'Right Slot'],
        ]);
        expect(result.precisionTitles).toEqual([
            'Exact Boundary',
            'Subsecond Correction',
        ]);
        expect(result.invalidTitles).toEqual(['Valid Archive']);
        expect(result.duplicateTitles).toEqual([
            'Corrected Duration',
            'Archived After Correction',
        ]);
        expect(result.legacyTitles).toEqual([
            'Inside UTC Retention',
            'Archive With Invalid End',
            'Updated Legacy Schedule',
            'Lowercase Correction',
            'Whitespace Archive',
            'Named Zone Archive',
            'Short GMT Offset Archive',
            'Annotated Zone Archive',
        ]);
        expect(result.repeatKeptProgrammeIds).toBe(true);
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
            'DELETE FROM epg_channel_names',
            'DELETE FROM epg_channel_sources',
            'DELETE FROM epg_channels',
            'COMMIT',
        ]);
    });

    it('preserves the original disk error after automatic rollback', () => {
        const failure = new Error('database or disk is full');
        const exec = jest.fn((statement: string) => {
            if (statement === 'DELETE FROM epg_programs') throw failure;
            if (statement === 'ROLLBACK') throw new Error('no transaction');
        });
        const { Database, database } = createDatabaseMock(exec);
        database.inTransaction = false;
        expect(() => new EpgDatabaseClearOperation(Database).run()).toThrow(
            failure
        );
        expect(exec).not.toHaveBeenCalledWith('ROLLBACK');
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
            'DELETE FROM epg_channel_names',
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
        const deleteAliasesSql =
            'DELETE FROM epg_channel_names WHERE source_url = ?';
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
        expect(preparedSql).toContain(deleteAliasesSql);
        expect(preparedSql).toContain(deleteOrphanChannelsSql);
        expect(preparedSql).not.toContain(
            'DELETE FROM epg_channels WHERE source_url = ?'
        );
        expect(statements.get(deleteProgramsSql)).toHaveBeenCalledWith(
            sourceUrl
        );
        expect(statements.get(deleteAliasesSql)).toHaveBeenCalledWith(
            sourceUrl
        );
        expect(statements.get(deleteOrphanChannelsSql)).toHaveBeenCalledWith(
            sourceUrl
        );
    });
});
