import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { EpgDatabase } from './epg-database';
import { prepareEpgDelta } from './epg-import-delta';
import { EpgImportStaging } from './epg-import-staging';
import type { ParsedChannel, ParsedProgram } from '@iptvnator/shared/epg-parser';

const databases: BetterSqlite3.Database[] = [];

function stagingDatabase() {
    const db = new BetterSqlite3(':memory:');
    databases.push(db);
    return db;
}

afterEach(() => {
    for (const db of databases.splice(0)) db.close();
});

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
        const db = stagingDatabase();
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
            (first, last) => {
                expect(first).toBe(appliedProgramCount + 1);
                appliedProgramCount = last;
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

        for (let i = 0; i < 21; i++) {
            const batch = Array.from({ length: 1000 }, (_, j) =>
                makeProgram(i * 1000 + j)
            );
            staging.insertPrograms([...batch, batch[0]]);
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
        const db = stagingDatabase();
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
            stagingDatabase(),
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
            stagingDatabase(),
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

describe('batched XMLTV publication', () => {
    const channel: ParsedChannel = {
        id: 'ch-1',
        displayName: [],
        icon: [],
        url: [],
    };
    const stamp = (i: number) =>
        new Date(Date.UTC(2099, 0, 1, 0, i)).toISOString();
    const slot = (i: number, end = i + 1) =>
        makeProgram(i, { start: stamp(i), stop: stamp(end) });

    function stage(rows: ParsedProgram[], fast: boolean) {
        const env = jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_DISABLE_EPG_FAST_IMPORT: fast ? '0' : '1',
        });
        try {
            const db = stagingDatabase();
            const prepare = db.prepare.bind(db);
            let writes = 0;
            jest.spyOn(db, 'prepare').mockImplementation((sql) => {
                const statement = prepare(sql);
                if (sql.includes('INSERT INTO epg_import_programmes')) {
                    const run = statement.run.bind(statement);
                    jest.spyOn(statement, 'run').mockImplementation(
                        (...args) => {
                            writes++;
                            return run(...args);
                        }
                    );
                }
                return statement;
            });
            const staging = new EpgImportStaging(
                db,
                () => undefined,
                () => undefined,
                () => undefined
            );
            staging.insertPrograms(rows);
            staging.commit();
            return {
                writes,
                programmes: db
                    .prepare(
                        'SELECT * FROM temp.epg_import_programmes ORDER BY sequence'
                    )
                    .all(),
                intervals: db
                    .prepare(
                        'SELECT * FROM temp.epg_import_coverage ORDER BY channel_id, start_at'
                    )
                    .all(),
            };
        } finally {
            env.restore();
        }
    }

    it('uses four statements per 1,000 rows and merges final intervals across page boundaries', () => {
        const rows = Array.from({ length: 1000 }, (_, i) => slot(999 - i));
        const fast = stage(rows, true);
        expect(fast.writes).toBe(4);
        expect(fast.intervals).toHaveLength(1);
        rows.push(
            slot(1000),
            slot(1001, 1100),
            slot(1001, 1002),
            { ...slot(1001), stop: '', desc: [{ lang: '', value: "O'Neil" }] },
            slot(1003),
            { ...slot(1003), channel: 'other' },
            slot(1004, 1004),
            { ...slot(1005), start: 'invalid' },
            { ...slot(1006), stop: '' },
            { ...slot(1000), title: [{ lang: '', value: 'nested' }] }
        );
        const result = stage(rows, true);
        const legacy = stage(rows, false);
        expect(result.writes).toBe(14);
        expect(result.programmes).toEqual(legacy.programmes);
        expect(result.intervals).toEqual(legacy.intervals);
        expect(result.intervals).toHaveLength(3);
        expect(result.programmes).toContainEqual(
            expect.objectContaining({
                title: 'Show 1001',
                stop: stamp(1002),
                description: "O'Neil",
            })
        );
    });

    it('keeps large staging pages private and pages tied starts without copying every interval', () => {
        const db = stagingDatabase();
        const mainPageSize = db.pragma('main.page_size', { simple: true });
        const exec = jest.spyOn(db, 'exec');
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            () => undefined
        );
        // The last title in index order supplies the longest end, on page two.
        const tied = Array.from({ length: 1001 }, (_, i) => ({
            ...slot(1, i === 0 ? 5 : 2),
            title: [{ lang: '', value: i === 0 ? 'Z' : 'A' + i }],
        }));
        staging.insertPrograms([...tied, slot(5), slot(7)]);
        staging.commit();
        expect(
            db
                .prepare(
                    'SELECT start_at, stop_at FROM temp.epg_import_coverage ORDER BY start_at'
                )
                .raw()
                .all()
        ).toEqual([
            [Date.parse(stamp(1)) / 1000, Date.parse(stamp(6)) / 1000],
            [Date.parse(stamp(7)) / 1000, Date.parse(stamp(8)) / 1000],
        ]);
        expect(db.pragma('main.page_size', { simple: true })).toBe(
            mainPageSize
        );
        expect(db.pragma('temp.cache_size', { simple: true })).toBe(-2048);
        expect(db.pragma('temp.page_size', { simple: true })).toBe(16384);
        expect(
            exec.mock.calls.some(([sql]) =>
                sql.includes('epg_import_intervals')
            )
        ).toBe(false);
    });

    it('seeks past the full index key on long single-channel schedules', () => {
        const db = stagingDatabase();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            () => undefined
        );
        staging.insertPrograms(Array.from({ length: 2001 }, (_, i) => slot(i)));
        const prepare = jest.spyOn(db, 'prepare');
        staging.commit();
        const query = prepare.mock.calls.find(([sql]) =>
            sql.includes('(channel_id, start_at, title) >')
        )?.[0];
        expect(query).toBeDefined();
        // A row-value subquery looks equivalent, but seeks only by channel
        // and scans from its first listing again on every page.
        const plan = db
            .prepare<unknown[], { detail: string }>(
                'EXPLAIN QUERY PLAN ' + query
            )
            .all('ch-1', Date.parse(stamp(999)) / 1000, 'Show 999');
        expect(
            plan.some(({ detail }) =>
                detail.includes('(channel_id,start_at,title)>(?,?,?)')
            )
        ).toBe(true);
    });

    it('filters mixed full batches and merges equivalent fractional instants like single inserts', () => {
        const rows = Array.from({ length: 500 }, (_, i) => slot(i));
        rows[0] = { ...slot(0), start: '2099-01-01T01:00:00.125+01:00' };
        rows[249] = { ...slot(249), stop: 'invalid' };
        rows[250] = { ...slot(0), start: '2099-01-01T00:00:00.125Z', stop: '' };
        rows[251] = { ...slot(251), start: 'invalid' };
        rows[252] = slot(252, 251);
        rows[253] = { ...slot(253), stop: '' };
        const fast = stage(rows, true);
        const legacy = stage(rows, false);
        expect(fast.programmes).toHaveLength(496);
        expect(fast.programmes).toEqual(legacy.programmes);
        expect(fast.intervals).toEqual(legacy.intervals);
    });

    it('skips matches by staging sequence across byte and batch boundaries and rebuilds them on retry', () => {
        const db = stagingDatabase();
        __databaseConnectionTestHooks.createTables(db);
        db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_epg_programs_dedup_v2
                 ON epg_programs(channel_id,start,title,source_url)`);
        const epg = new EpgDatabase(
            jest.fn(() => db) as unknown as typeof BetterSqlite3
        );
        const source = 'https://guide.example/replay.xml';
        const rows = Array.from({ length: 1009 }, (_, i) => slot(i));
        epg.insertChannels([channel], source);
        epg.insertPrograms([...rows].reverse(), source, true);
        const staging = epg.createImport(source);
        staging.insertChannels([channel]);
        staging.insertPrograms(rows);
        const edits = [0, 7, 8, 999, 1000, 1008];
        staging.insertPrograms(
            edits.map((i) => ({
                ...slot(i),
                desc: [{ lang: '', value: 'Edited' }],
            }))
        );
        staging.insertPrograms([slot(1009)]);
        expect(() =>
            staging.commit(undefined, { onBeforeCommit: () => false })
        ).toThrow('EPG import cancelled');
        db.prepare(
            "UPDATE epg_programs SET description = 'Changed' WHERE title = ?"
        ).run('Show 3');
        staging.commit();
        expect(
            db
                .prepare(
                    "SELECT COUNT(*) FROM epg_programs WHERE description = 'Changed'"
                )
                .pluck()
                .get()
        ).toBe(0);
        expect(
            db
                .prepare(
                    'SELECT title FROM epg_programs WHERE description IS NOT NULL ORDER BY start'
                )
                .pluck()
                .all()
        ).toEqual(edits.map((i) => 'Show ' + i));
        // AUTOINCREMENT advances for edits and the intervening change only.
        expect(
            db.prepare('SELECT MAX(id) FROM epg_programs').pluck().get()
        ).toBe(rows.length + edits.length + 2);
        expect(
            db
                .prepare(
                    "SELECT COUNT(*) FROM temp.epg_import_decisions WHERE action = 'same'"
                )
                .pluck()
                .get()
        ).toBe(0);
    });

    it('discards partial coverage on cancellation and can retry the same import', () => {
        const db = stagingDatabase();
        const publish = jest.fn();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            publish,
            () => undefined
        );
        staging.insertPrograms(
            Array.from({ length: 1001 }, (_, i) => slot(2 * i))
        );
        const coverage = db
            .prepare('SELECT COUNT(*) FROM temp.epg_import_coverage')
            .pluck();
        expect(() =>
            staging.commit(undefined, {
                shouldAbort: () => {
                    const merged = coverage.get() as number;
                    return merged > 0 && merged < 1001;
                },
            })
        ).toThrow('EPG import cancelled');
        expect(coverage.get()).toBe(0);
        expect(publish).not.toHaveBeenCalled();

        staging.commit();
        expect(coverage.get()).toBe(1001);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish).toHaveBeenCalledWith(1, 1001);
    });

    it('rolls back all statements when a later row in the input batch fails', () => {
        const db = stagingDatabase();
        const staging = new EpgImportStaging(
            db,
            () => undefined,
            () => undefined,
            () => undefined
        );
        staging.insertPrograms([slot(1)]);
        db.exec(`CREATE TEMP TRIGGER reject_programme BEFORE INSERT ON epg_import_programmes
            WHEN NEW.title='Show 380' BEGIN SELECT RAISE(ABORT,'reject batch'); END`);
        expect(() =>
            staging.insertPrograms(
                Array.from({ length: 500 }, (_, i) => slot(i + 2))
            )
        ).toThrow('reject batch');
        expect(staging.countProgrammes()).toBe(1);
    });

    it('streams a single publication, checks cancellation mid-statement and can retry', () => {
        const db = stagingDatabase();
        __databaseConnectionTestHooks.createTables(db);
        const open = jest.fn(() => db) as unknown as typeof BetterSqlite3;
        const staging = new EpgDatabase(open).createImport(
            'https://guide.example/test.xml'
        );
        staging.insertChannels([channel]);
        let attempts = 0;
        db.function('record_attempt', () => ++attempts);
        db.exec(`CREATE TEMP TRIGGER count_inserts BEFORE INSERT ON epg_programs
                 BEGIN SELECT record_attempt(); END`);
        for (let i = 0; i < 21; i++) {
            staging.insertPrograms(
                Array.from({ length: 1000 }, (_, j) => slot(i * 1000 + j))
            );
        }
        const prepare = db.prepare.bind(db);
        let statements = 0;
        let running = false;
        jest.spyOn(db, 'prepare').mockImplementation((sql) => {
            const stmt = prepare(sql);
            if (sql.includes('INSERT INTO epg_programs (')) {
                const run = stmt.run.bind(stmt);
                jest.spyOn(stmt, 'run').mockImplementation((...args) => {
                    statements++;
                    running = true;
                    try {
                        return run(...args);
                    } finally {
                        running = false;
                    }
                });
            }
            return stmt;
        });
        expect(() =>
            staging.commit(undefined, {
                shouldAbort: () => attempts >= 1500,
            })
        ).toThrow('EPG import cancelled');
        expect(attempts).toBe(2000);
        expect(statements).toBe(2);
        db.exec('DROP TRIGGER count_inserts');
        let checks = 0;
        expect(() =>
            staging.commit(undefined, {
                shouldAbort: () => running && ++checks === 2,
            })
        ).toThrow('EPG import cancelled');
        expect(checks).toBe(2);
        expect(
            db.prepare('SELECT COUNT(*) FROM epg_programs').pluck().get()
        ).toBe(0);
        statements = 0;
        const ticks: number[] = [];
        staging.commit((done) => {
            expect(running).toBe(true);
            ticks.push(done);
        });
        expect(ticks).toEqual([10_000, 20_000]);
        expect(
            db.prepare('SELECT COUNT(*) FROM epg_programs').pluck().get()
        ).toBe(21_000);
        expect(statements).toBe(1);
    });

    it('updates the end only on rescheduled rows when a source also edits descriptions', () => {
        const db = stagingDatabase();
        __databaseConnectionTestHooks.createTables(db);
        db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_epg_programs_dedup_v2
                 ON epg_programs(channel_id,start,title,source_url);
                 CREATE TABLE touches (id INTEGER, field TEXT);
                 CREATE TRIGGER ends AFTER UPDATE OF stop ON epg_programs
                     BEGIN INSERT INTO touches VALUES (NEW.id, 'stop'); END;
                 CREATE TRIGGER edits AFTER UPDATE ON epg_programs
                     BEGIN INSERT INTO touches VALUES (NEW.id, 'any'); END;`);
        const open = jest.fn(() => db) as unknown as typeof BetterSqlite3;
        const epg = new EpgDatabase(open);
        const source = 'https://guide.example/test.xml';
        epg.insertChannels([channel], source);
        epg.insertPrograms([slot(1), slot(5), slot(8)], source, true);
        const staging = epg.createImport(source);
        staging.insertChannels([channel]);
        staging.insertPrograms([
            { ...slot(1, 3), desc: [{ lang: '', value: 'Edited' }] },
            { ...slot(5), desc: [{ lang: '', value: 'News' }] },
            slot(8),
            slot(11),
        ]);
        staging.commit();
        expect(
            db
                .prepare('SELECT id FROM touches WHERE field=? ORDER BY id')
                .pluck()
                .all('stop')
        ).toEqual([1]);
        expect(
            db
                .prepare('SELECT id FROM touches WHERE field=? ORDER BY id')
                .pluck()
                .all('any')
        ).toEqual([1, 2]);
        expect(
            db
                .prepare(
                    'SELECT id, description, stop FROM epg_programs ORDER BY id'
                )
                .raw()
                .all()
        ).toEqual([
            [1, 'Edited', stamp(3)],
            [2, 'News', stamp(6)],
            [3, null, stamp(9)],
            [6, null, stamp(12)],
        ]);
    });

    it.each([
        { end: 2, stopUpdates: 0 },
        { end: 3, stopUpdates: 1 },
    ])(
        'only touches the end-time indexes when the end changes to minute $end',
        ({ end, stopUpdates }) => {
            const db = stagingDatabase();
            __databaseConnectionTestHooks.createTables(db);
            db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_epg_programs_dedup_v2
                    ON epg_programs(channel_id,start,title,source_url);
                 CREATE TABLE changed_ends (id INTEGER);
                 CREATE TRIGGER watch_ends AFTER UPDATE OF stop ON epg_programs
                    BEGIN INSERT INTO changed_ends VALUES (NEW.id); END;`);
            const open = jest.fn(() => db) as unknown as typeof BetterSqlite3;
            const epg = new EpgDatabase(open);
            const source = 'https://guide.example/test.xml';
            epg.insertChannels([channel], source);
            epg.insertPrograms([slot(1), slot(4)], source, true);
            const staging = epg.createImport(source);
            staging.insertChannels([channel]);
            staging.insertPrograms([
                { ...slot(1, end), desc: [{ lang: '', value: 'Edited' }] },
                slot(4),
                slot(6),
            ]);
            staging.commit();
            expect(
                db.prepare('SELECT COUNT(*) FROM changed_ends').pluck().get()
            ).toBe(stopUpdates);
            expect(
                db
                    .prepare(
                        'SELECT id, description, stop FROM epg_programs ORDER BY start'
                    )
                    .all()
            ).toEqual([
                { id: 1, description: 'Edited', stop: stamp(end) },
                { id: 2, description: null, stop: stamp(5) },
                { id: 4, description: null, stop: stamp(7) },
            ]);
        }
    );

    it.each([8_388_608, 8_388_609])(
        'finds the last staged match at sequence %i on either side of the bitmap limit',
        (total) => {
            const db = stagingDatabase();
            __databaseConnectionTestHooks.createTables(db);
            const open = jest.fn(() => db) as unknown as typeof BetterSqlite3;
            const epg = new EpgDatabase(open);
            const source = 'https://guide.example/large.xml';
            epg.insertChannels([channel], source);
            epg.insertPrograms([slot(1)], source, true);
            const staging = epg.createImport(source);
            staging.insertChannels([channel]);
            staging.insertPrograms([slot(1), slot(2)]);
            // Exercise the boundary without manufacturing millions of rows.
            db.prepare(
                'UPDATE temp.epg_import_programmes SET sequence=? WHERE sequence=1'
            ).run(total);
            const delta = prepareEpgDelta(db, source, stamp(0), total);
            expect(delta?.unchanged).toBe(1);
            expect(
                db
                    .prepare(
                        `SELECT sequence FROM temp.epg_import_programmes
                    WHERE 1 ${delta?.excludeUnchanged}`
                    )
                    .pluck()
                    .all()
            ).toEqual([2]);
            expect(
                db
                    .prepare(
                        "SELECT COUNT(*) FROM temp.epg_import_decisions WHERE action='same'"
                    )
                    .pluck()
                    .get()
            ).toBe(total > 8_388_608 ? 1 : 0);
        }
    );

    it.each([
        { total: 1, changed: false },
        { total: 1, changed: true },
        { total: 1001, changed: false },
        { total: 1001, changed: true },
    ])(
        'checks the snapshot before skipping $total matches (concurrent change $changed)',
        ({ total, changed }) => {
            const directory = mkdtempSync(join(tmpdir(), 'epg-version-'));
            const env = jest.replaceProperty(process, 'env', {
                ...process.env,
                IPTVNATOR_E2E_DATA_DIR: directory,
                IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
            });
            const file = getIptvnatorDatabasePath();
            const db = new BetterSqlite3(file);
            const other = new BetterSqlite3(file, { timeout: 0 });
            try {
                __databaseConnectionTestHooks.createTables(db);
                db.exec(
                    'CREATE UNIQUE INDEX IF NOT EXISTS idx_epg_programs_dedup_v2 ON epg_programs(channel_id,start,title,source_url)'
                );
                const source = 'https://guide.example/test.xml';
                const open = jest.fn(
                    () => db
                ) as unknown as typeof BetterSqlite3;
                const epg = new EpgDatabase(open);
                epg.insertChannels([channel], source);
                const rows = Array.from({ length: total }, (_, i) =>
                    slot(i + 1)
                );
                epg.insertPrograms(rows, source, true);
                const staging = epg.createImport(source);
                staging.insertChannels([
                    {
                        ...channel,
                        displayName: [{ lang: '', value: 'Renamed' }],
                    },
                ]);
                staging.insertPrograms(rows);
                const prepare = jest.spyOn(db, 'prepare');
                let checked = false;
                staging.commit(undefined, {
                    shouldAbort: () => {
                        if (
                            !checked &&
                            !db.inTransaction &&
                            db
                                .prepare(
                                    "SELECT 1 FROM sqlite_temp_schema WHERE name='epg_import_decisions'"
                                )
                                .get()
                        ) {
                            expect(
                                db
                                    .prepare(
                                        "SELECT COUNT(*) FROM temp.epg_import_decisions WHERE action='same'"
                                    )
                                    .pluck()
                                    .get()
                            ).toBe(total === 1 ? 1 : 0);
                            checked = true;
                            if (changed)
                                other.exec(
                                    "UPDATE epg_programs SET description='Intervening change', stop='2099-01-01T00:07:00.000Z' WHERE id=1"
                                );
                        }
                        return false;
                    },
                });
                expect(checked).toBe(true);
                expect(
                    db
                        .prepare('SELECT stop FROM epg_programs WHERE id=1')
                        .pluck()
                        .get()
                ).toBe(stamp(2));
                expect(
                    prepare.mock.calls.some(([sql]) =>
                        sql.includes('INSERT INTO epg_programs (')
                    )
                ).toBe(changed);
                expect(
                    db
                        .prepare('SELECT description FROM epg_programs')
                        .pluck()
                        .all()
                ).toEqual(Array(total).fill(null));
                expect(
                    db
                        .prepare('SELECT display_name FROM epg_channels')
                        .pluck()
                        .get()
                ).toBe('Renamed');
            } finally {
                db.close();
                other.close();
                env.restore();
                rmSync(directory, { recursive: true, force: true });
            }
        }
    );
});
