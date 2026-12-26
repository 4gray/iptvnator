import Database from 'better-sqlite3';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { closeDatabase, initDatabase } from '@iptvnator/shared/database';
import {
    activeEpgPath,
    hasEpgStartSearchIndex,
    epgReader,
    closeEpgReader,
} from '@iptvnator/shared/database/epg-cache';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { getGuideDatabase, cachedEpgSources } from '../database/epg-reader';
import {
    getDatabaseStorageUsage,
    compactDatabase,
} from '../database/operations/storage-usage.operations';
import { readAcrossGuideMove } from '../database/epg-read-consistency';
import { epgQueryService, readGuide } from '../events/epg-query.main';
import { getCurrentEpgPrograms } from '../database/operations/epg-current-programs.operations';
import { EpgRevalidation } from '@iptvnator/shared/epg-store';
import { ensureEpgCache } from './epg-cache-migration';
import type { ParsedProgram } from '@iptvnator/shared/epg-parser';
import {
    EpgDatabase,
    EpgDatabaseClearOperation,
    EpgDatabaseSourceClearOperation,
} from './epg-database';

const source = 'https://guide.example/test.xml';
const channel = {
    id: 'shared',
    displayName: [{ lang: '', value: 'Current' }],
    icon: [],
    url: [],
};
const listing = {
    channel: channel.id,
    start: '2099-02-10T10:00:00.000Z',
    stop: '2099-02-10T11:00:00.000Z',
    title: [{ lang: '', value: 'News' }],
    desc: [],
    category: [],
    icon: [],
    date: '',
    rating: [],
    episodeNum: [],
};

describe('profile-local XMLTV cache', () => {
    let directory: string;
    let file: string;
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'epg-cache-'));
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_E2E_DATA_DIR: directory,
            IPTVNATOR_SOURCE_PROFILE: 'b'.repeat(64),
            IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
        });
        file = getIptvnatorDatabasePath();
    });
    afterEach(() => {
        closeDatabase();
        jest.restoreAllMocks();
        rmSync(directory, { recursive: true, force: true });
    });

    it.each(['0.19.0', '0.20.0', '0.21.0', '0.22.0', '0.23.0', '0.24.0'])(
        'preserves %s listings, aliases and manual bindings across restart',
        async (version) => {
            const old = new Database(file);
            old.exec(
                readFileSync(
                    resolve(
                        'libs/shared/database/src/lib/testing/fixtures',
                        `v${version}-schema.sql`
                    ),
                    'utf8'
                )
            );
            old.prepare(
                'INSERT INTO epg_channels(id,display_name,source_url) VALUES (?,?,?)'
            ).run('shared', 'Previous', source);
            old.exec(`INSERT INTO epg_programs (id,channel_id,title,start,stop)
            VALUES (42, 'shared', 'Archive', '209901010000 +0000', '209901010100 +0000')`);
            old.close();
            const { $client: catalog } = await initDatabase();

            catalog
                .prepare(
                    "INSERT INTO epg_channel_sources(channel_id,source_url,display_name,write_order) VALUES ('shared',?,'Previous',7)"
                )
                .run(source);
            catalog
                .prepare(
                    "INSERT INTO epg_channel_names VALUES ('shared',?,'Alternate')"
                )
                .run(source);
            catalog.exec(
                "INSERT INTO epg_channel_mappings(channel_key,epg_channel_id) VALUES('manual','shared')"
            );
            expect(epgReader(catalog)).toBe(catalog);
            const path = ensureEpgCache(Database, file);
            expect(path).not.toBe(file);
            expect(activeEpgPath(catalog)).toBe(path);
            expect(
                catalog
                    .prepare('SELECT count(*) FROM epg_programs')
                    .pluck()
                    .get()
            ).toBe(0);
            const guide = (await getGuideDatabase()).$client;
            expect(guide.readonly).toBe(true);
            expect(guide.pragma('journal_mode', { simple: true })).toBe('wal');
            expect(hasEpgStartSearchIndex(guide)).toBe(
                hasEpgStartSearchIndex(catalog)
            );
            expect(
                guide
                    .prepare(
                        `SELECT p.id, p.source_url, n.display_name, c.write_order, m.channel_key
            FROM epg_programs p JOIN epg_channel_names n USING(channel_id, source_url)
            JOIN epg_channel_sources c USING(channel_id, source_url)
            JOIN epg_channel_mappings m ON p.channel_id=m.epg_channel_id`
                    )
                    .get()
            ).toEqual({
                id: 42,
                source_url: source,
                display_name: 'Alternate',
                write_order: 7,
                channel_key: 'manual',
            });
            expect(() =>
                guide.exec('DELETE FROM catalog.epg_channel_mappings')
            ).toThrow();
            closeDatabase();
            expect(guide.open).toBe(false);
            const reopened = (await initDatabase()).$client;
            expect(ensureEpgCache(Database, file)).toBe(path);
            expect(
                epgReader(reopened)
                    .prepare('SELECT title FROM epg_programs')
                    .pluck()
                    .get()
            ).toBe('Archive');
            const clear = new EpgDatabaseSourceClearOperation(Database, true);
            try {
                clear.run(source);
            } finally {
                clear.close();
            }
            expect(
                epgReader(reopened)
                    .prepare('SELECT count(*) FROM epg_programs')
                    .pluck()
                    .get()
            ).toBe(0);
            expect(
                reopened
                    .prepare('SELECT channel_key FROM epg_channel_mappings')
                    .pluck()
                    .get()
            ).toBe('manual');
        }
    );

    it('retries a now-playing lookup spanning activation exactly once', async () => {
        const { $client: catalog } = await initDatabase();
        catalog.exec(`INSERT INTO epg_channels(id,display_name,source_url) VALUES('a','Test','owner');
            INSERT INTO epg_programs(channel_id,title,start,stop,source_url)
            VALUES('a','Show','2099-01-01T10:00:00.000Z','2099-01-01T11:00:00.000Z','owner')`);
        const lookup = jest.fn(async () => {
            const db = await getGuideDatabase();
            const pending = getCurrentEpgPrograms(db, {
                channelIds: ['a'],
                options: { nowMs: Date.parse('2099-01-01T10:30:00Z') },
            });
            if (db.$client === catalog) ensureEpgCache(Database, file);
            return pending;
        });
        const answer = await readAcrossGuideMove(getGuideDatabase, lookup);
        expect(answer.a?.title).toBe('Show');
        expect(lookup).toHaveBeenCalledTimes(2);
        await readAcrossGuideMove(getGuideDatabase, lookup);
        expect(lookup).toHaveBeenCalledTimes(3);
    });

    it('reports progress while copying sparse IDs without exposing a partial guide', async () => {
        const { $client: db } = await initDatabase();
        db.exec(`INSERT INTO epg_channels(id,display_name,source_url) VALUES('a','Test','owner');
            WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n<50001)
            INSERT INTO epg_programs(id,channel_id,title,start,stop,source_url)
            SELECT n*3,'a','Test',n,n+1,'owner' FROM rows`);
        const progress = jest.fn(() =>
            expect(activeEpgPath(db)).toBeUndefined()
        );
        ensureEpgCache(Database, file, 'import', progress);
        expect(progress.mock.calls.length).toBeGreaterThan(4);
        expect(
            epgReader(db)
                .prepare('SELECT count(*),max(id) FROM epg_programs')
                .raw()
                .get()
        ).toEqual([50001, 150003]);
    });

    it('leaves a failed source backfill retryable before activation', async () => {
        const { $client: db } = await initDatabase();
        db.exec(`DELETE FROM app_state WHERE key='migration:epg-program-source-url-backfill:v1';
            INSERT INTO epg_channels(id, display_name, source_url) VALUES('a','Test','owner');
            INSERT INTO epg_programs(channel_id,title,start,stop) VALUES('a','Show','1','2')`);
        expect(ensureEpgCache(Database, file)).toBe(file);
        expect(activeEpgPath(db)).toBeUndefined();
        closeDatabase();
        const { $client: reopened } = await initDatabase();
        expect(ensureEpgCache(Database, file)).not.toBe(file);
        expect(
            epgReader(reopened)
                .prepare('SELECT source_url FROM epg_programs')
                .pluck()
                .get()
        ).toBe('owner');
    });

    it('keeps the catalogue and lookup fallbacks available with a damaged guide', async () => {
        await initDatabase();
        const path = ensureEpgCache(Database, file);
        closeDatabase();
        writeFileSync(path, 'damaged');
        const { $client: catalog } = await initDatabase();
        expect(activeEpgPath(catalog)).toBe(path);
        expect(
            catalog.prepare('SELECT count(*) FROM playlists').pluck().get()
        ).toBe(0);
        await expect(
            readGuide(() => epgQueryService.getChannelPrograms('a'))
        ).resolves.toEqual([]);
        await expect(
            readGuide(() =>
                epgQueryService.getChannelPrograms('a', { rejectOnError: true })
            )
        ).rejects.toThrow('XMLTV schedule unavailable');
    });

    it('rejects strict coverage when the new guide cannot open after activation', async () => {
        await initDatabase();
        const coverage = readGuide(async () => {
            const path = ensureEpgCache(Database, file);
            writeFileSync(path, 'damaged');
            return [];
        }, true);
        await expect(coverage).rejects.toThrow();
    });

    it('retains a successful lookup when the final guide probe fails', async () => {
        const db = await initDatabase();
        const probe = jest
            .fn()
            .mockResolvedValueOnce(db)
            .mockRejectedValueOnce(new Error('unavailable'));
        const read = jest.fn().mockResolvedValue([listing]);
        await expect(readAcrossGuideMove(probe, read)).resolves.toEqual([
            listing,
        ]);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reserves the legacy writer before the source clear takes a snapshot', async () => {
        const { $client: catalog } = await initDatabase();
        catalog.pragma('busy_timeout = 0');
        const competingWrite = catalog.prepare(
            "INSERT INTO app_state(key,value) VALUES('other','ok')"
        );
        let blocked = false;
        const Open = function (name: string, options?: Database.Options) {
            return new Database(name, {
                ...options,
                verbose(sql) {
                    if (!String(sql).includes('UPDATE epg_channels SET'))
                        return;
                    try {
                        competingWrite.run();
                    } catch (error) {
                        expect(error).toMatchObject({ code: 'SQLITE_BUSY' });
                        blocked = true;
                    }
                },
            });
        } as unknown as typeof Database;
        const clear = new EpgDatabaseSourceClearOperation(Open, true);
        try {
            clear.run('old');
        } finally {
            clear.close();
        }
        expect(blocked).toBe(true);
    });

    it('retries optional search indexing on the active guide at startup', async () => {
        await initDatabase();
        const path = ensureEpgCache(Database, file);
        const guide = new Database(path);
        guide.exec('DROP INDEX idx_epg_programs_start_instant_v1');
        guide.close();
        closeDatabase();
        const { $client: reopened } = await initDatabase();
        expect(hasEpgStartSearchIndex(epgReader(reopened))).toBe(true);
        expect(activeEpgPath(reopened)).toBe(path);
    });

    it('clears only the retired source without moving or reviving the legacy guide', async () => {
        const { $client: db } = await initDatabase();
        db.exec(`INSERT INTO epg_channels(id,display_name,source_url) VALUES('a','A','old'), ('b','B','kept');
            INSERT INTO epg_programs(channel_id,title,start,stop,source_url) VALUES('a','A','1','2','old'), ('b','B','1','2','kept');
            CREATE TRIGGER interrupt BEFORE UPDATE OF key ON app_state
            BEGIN SELECT RAISE(ABORT,'switch failed'); END`);
        expect(() => ensureEpgCache(Database, file)).toThrow('switch failed');
        db.exec('DROP TRIGGER interrupt');
        const clear = new EpgDatabaseSourceClearOperation(Database, true);
        try {
            clear.run('old');
        } finally {
            clear.close();
        }
        expect(activeEpgPath(db)).toBeUndefined();
        expect(
            db
                .prepare(
                    "SELECT value FROM app_state WHERE key='epg-cache:pending:v1'"
                )
                .get()
        ).toBeUndefined();
        expect(
            db.prepare('SELECT source_url FROM epg_programs').pluck().all()
        ).toEqual(['kept']);
        ensureEpgCache(Database, file);
        expect(
            epgReader(db)
                .prepare('SELECT source_url FROM epg_programs')
                .pluck()
                .all()
        ).toEqual(['kept']);
    });

    it('finds each programme source once, skipping legacy NULLs', async () => {
        const { $client: catalog } = await initDatabase();
        catalog.exec(`INSERT INTO epg_channels(id,display_name,source_url) VALUES('test','Test','a');
            INSERT INTO epg_programs(channel_id,title,start,stop,source_url)
            VALUES ('test','Old','1','2',NULL), ('test','A','2','3','b'),
                   ('test','B','3','4','a'), ('test','C','4','5','b')`);
        ensureEpgCache(Database, file);
        expect(cachedEpgSources(await getGuideDatabase())).toEqual([
            { url: 'a' },
            { url: 'b' },
        ]);
    });

    it('clears an unmigrated guide without copying the archive first', async () => {
        const { $client: catalog } = await initDatabase();
        catalog.exec(
            "INSERT INTO epg_channels(id,display_name,source_url) VALUES('test','Test','a')"
        );
        const clear = new EpgDatabaseClearOperation(Database, true);
        try {
            clear.run();
        } finally {
            clear.close();
        }
        expect(activeEpgPath(catalog)).toBeUndefined();
        expect(cachedEpgSources(await getGuideDatabase())).toEqual([]);
    });

    it('upgrades a pre-XMLTV profile without losing its playlists', async () => {
        const old = new Database(file);
        old.exec(
            readFileSync(
                resolve(
                    'libs/shared/database/src/lib/testing/fixtures/v0.17.1-schema.sql'
                ),
                'utf8'
            )
        );
        old.exec(
            "INSERT INTO playlists(id, name, type) VALUES ('test','Example','m3u-url')"
        );
        old.close();
        await initDatabase();
        const path = ensureEpgCache(Database, file);
        closeDatabase();
        const { $client: reopened } = await initDatabase();
        expect(ensureEpgCache(Database, file)).toEqual(path);
        expect(
            epgReader(reopened)
                .prepare('SELECT count(*) FROM epg_programs')
                .pluck()
                .get()
        ).toBe(0);
        expect(
            reopened.prepare('SELECT name FROM playlists').pluck().get()
        ).toBe('Example');
    });

    it('can clear a pending move without attempting another copy or resurrecting data', async () => {
        const { $client: catalog } = await initDatabase();
        catalog
            .prepare(
                "INSERT INTO epg_channels(id,display_name,source_url) VALUES('shared','Previous',?)"
            )
            .run(source);
        const id = 'c'.repeat(32);
        const pending = join(dirname(file), `epg-${id}.db`);
        catalog
            .prepare(
                "INSERT INTO app_state(key,value) VALUES('epg-cache:pending:v1',?)"
            )
            .run(id);
        const cache = new Database(pending);
        cache.exec(
            "CREATE TABLE epg_channels(id TEXT PRIMARY KEY); INSERT INTO epg_channels VALUES('partial')"
        );
        cache.close();
        const clear = new EpgDatabaseClearOperation(Database, true);
        try {
            clear.run();
        } finally {
            clear.close();
        }
        expect(existsSync(pending)).toBe(false);
        expect(
            catalog
                .prepare(
                    "SELECT count(*) FROM app_state WHERE key LIKE 'epg-cache:%'"
                )
                .pluck()
                .get()
        ).toBe(0);
        ensureEpgCache(Database, file);
        expect(cachedEpgSources(await getGuideDatabase())).toEqual([]);
    });

    it('keeps the old guide readable after SQLITE_FULL and retries the move', async () => {
        const { $client: catalog } = await initDatabase();
        catalog.exec(`INSERT INTO epg_channels(id, display_name, source_url) VALUES('t','Test','a');
            INSERT INTO epg_programs(channel_id, start, stop, title, description, source_url)
            VALUES('t','1','2','Archive',hex(zeroblob(200000)),'a')`);
        const limited = new Proxy(Database, {
            construct(target, args) {
                const db = new target(...args);
                if (db.name !== file) db.pragma('max_page_count = 64');
                return db;
            },
        });
        expect(() => ensureEpgCache(limited, file)).toThrow(
            expect.objectContaining({ code: 'SQLITE_FULL' })
        );
        expect(activeEpgPath(catalog)).toBeUndefined();
        const title = () =>
            epgReader(catalog)
                .prepare('SELECT title FROM epg_programs')
                .pluck()
                .get();
        expect(title()).toBe('Archive');
        const cache = ensureEpgCache(Database, file);
        expect(activeEpgPath(catalog)).toBe(cache);
        expect(title()).toBe('Archive');
    });

    it('recovers a failed handoff without publishing an empty cache', async () => {
        const { $client: catalog } = await initDatabase();
        catalog
            .prepare(
                "INSERT INTO epg_channels(id,display_name,source_url) VALUES('shared','Previous',?)"
            )
            .run(source);
        catalog.exec(`CREATE TRIGGER fail_switch BEFORE DELETE ON epg_channels
            BEGIN SELECT RAISE(ABORT, 'switch failed'); END`);
        expect(() => ensureEpgCache(Database, file)).toThrow('switch failed');
        expect(activeEpgPath(catalog)).toBeUndefined();
        expect(
            epgReader(catalog)
                .prepare('SELECT id FROM epg_channels')
                .pluck()
                .get()
        ).toBe('shared');
        catalog.exec('DROP TRIGGER fail_switch');
        ensureEpgCache(Database, file);
        expect(epgReader(catalog)).not.toBe(catalog);
        expect(
            epgReader(catalog)
                .prepare('SELECT id FROM epg_channels')
                .pluck()
                .all()
        ).toEqual(['shared']);
    });

    it('leaves catalogue writes available inside publication, with readers on the previous guide', async () => {
        const { $client: catalog } = await initDatabase();
        const writer = new EpgDatabase(Database, true);
        const reader = new Database(file, { readonly: true });
        const snapshot = epgReader(reader);
        catalog.pragma('busy_timeout = 0');
        try {
            const stage = writer.createImport(source);
            stage.insertChannels([channel]);
            stage.insertPrograms([listing, { ...listing, channel: 'unknown' }]);
            stage.commit(undefined, {
                onBeforeCommit: () => {
                    catalog.exec(
                        "BEGIN IMMEDIATE; INSERT INTO app_state(key,value) VALUES('test','committed'); COMMIT"
                    );
                    expect(
                        snapshot
                            .prepare('SELECT count(*) FROM epg_programs')
                            .pluck()
                            .get()
                    ).toBe(0);
                    return true;
                },
            });
            expect(
                snapshot.prepare('SELECT title FROM epg_programs').pluck().all()
            ).toEqual(['News']);
            expect(
                catalog
                    .prepare("SELECT value FROM app_state WHERE key='test'")
                    .pluck()
                    .get()
            ).toBe('committed');
        } finally {
            writer.close();
            closeEpgReader(reader);
            reader.close();
        }
        const usage = getDatabaseStorageUsage(catalog, file);
        expect(usage.parts.find((part) => part.kind === 'epg')?.items).toEqual([
            expect.objectContaining({ count: 1, id: source }),
        ]);
        expect(compactDatabase(catalog, file).status).toBe('compacted');
        const clear = new EpgDatabaseClearOperation(Database, true);
        try {
            clear.run();
        } finally {
            clear.close();
        }
        expect(
            epgReader(catalog)
                .prepare('SELECT count(*) FROM epg_channels')
                .pluck()
                .get()
        ).toBe(0);
    });

    it('skips identical rows, applies metadata changes and restores the previous guide on failure', async () => {
        await initDatabase();
        const load = (programmes: ParsedProgram[]) => {
            const writer = new EpgDatabase(Database, true);
            try {
                const staged = writer.createImport(source);
                staged.insertChannels([channel]);
                staged.insertPrograms(programmes);
                staged.commit();
            } finally {
                writer.close();
            }
        };
        const second = {
            ...listing,
            start: listing.stop,
            stop: '2099-02-10T12:00:00.000Z',
        };
        load([listing, second]);
        const path = ensureEpgCache(Database, file);
        const inspect = new Database(path);
        try {
            const select = inspect.prepare(
                'SELECT id, title, description, stop FROM epg_programs ORDER BY start'
            );
            const before = select.all();
            inspect.exec(`CREATE TRIGGER unchanged BEFORE INSERT ON epg_programs WHEN NEW.start = '2099-02-10T10:00:00.000Z'
                BEGIN SELECT RAISE(ABORT, 'unexpected upsert'); END;`);
            load([listing, second]);
            expect(select.all()).toEqual(before);
            const edit = {
                ...second,
                stop: '',
                desc: [{ lang: '', value: 'New description' }],
            };
            load([listing, edit]);
            expect(select.all()).toEqual([
                before[0],
                { ...(before[1] as object), description: 'New description' },
            ]);
            const revised = select.all();
            expect(() =>
                load([
                    { ...listing, title: [{ lang: '', value: 'Replacement' }] },
                ])
            ).toThrow('unexpected upsert');
            expect(select.all()).toEqual(revised);
            expect(inspect.pragma('foreign_key_check')).toEqual([]);
        } finally {
            inspect.close();
        }
    });

    it('keeps the previous source intact after a failed cache copy and retries', async () => {
        const { $client: catalog } = await initDatabase();
        catalog
            .prepare(
                "INSERT INTO epg_channels(id,display_name,source_url) VALUES('shared','Previous',?)"
            )
            .run(source);
        catalog.exec('ALTER TABLE epg_channel_names RENAME TO saved_names');
        expect(() => ensureEpgCache(Database, file)).toThrow(
            /epg_channel_names/
        );
        expect(activeEpgPath(catalog)).toBeUndefined();
        expect(
            catalog.prepare('SELECT id FROM epg_channels').pluck().get()
        ).toBe('shared');
        catalog.exec('ALTER TABLE saved_names RENAME TO epg_channel_names');
        ensureEpgCache(Database, file);
        expect(
            epgReader(catalog)
                .prepare('SELECT id FROM epg_channels')
                .pluck()
                .all()
        ).toEqual(['shared']);
    });

    it('rolls back all indexes on cancellation and builds only the needed indexes on first load', async () => {
        await initDatabase();
        const inspect = new Database(ensureEpgCache(Database, file));
        const indexes = () =>
            inspect
                .prepare(
                    "SELECT name FROM sqlite_schema WHERE tbl_name='epg_programs' AND type='index' ORDER BY name"
                )
                .pluck()
                .all();
        const before = indexes();
        expect(before).toContain('idx_epg_programs_start_instant_v1');
        const run = (cancel: boolean) => {
            const writer = new EpgDatabase(Database, true);
            try {
                const stage = writer.createImport(source);
                stage.insertChannels([channel]);
                stage.insertPrograms(
                    Array.from({ length: 10_000 }, (_, i) => ({
                        ...listing,
                        title: [{ lang: '', value: 'Show ' + i }],
                    }))
                );
                let loaded = false;
                stage.commit(
                    () => {
                        loaded = true;
                    },
                    { shouldAbort: () => cancel && loaded }
                );
            } finally {
                writer.close();
            }
        };
        try {
            expect(() => run(true)).toThrow('cancelled');
            expect(indexes()).toEqual(before);
            expect(
                inspect.prepare('SELECT 1 FROM epg_programs LIMIT 1').get()
            ).toBeUndefined();
            run(false);
            expect(indexes()).toEqual(
                [...before, 'idx_epg_programs_dedup_v2']
                    .filter(
                        (name) =>
                            name !== 'idx_epg_programs_channel' &&
                            name !== 'idx_epg_programs_source'
                    )
                    .sort()
            );
            expect(inspect.pragma('integrity_check', { simple: true })).toBe(
                'ok'
            );
        } finally {
            inspect.close();
        }
    });

    it('rejects stale decisions when another connection publishes before the writer lock', async () => {
        await initDatabase();
        const first = new EpgDatabase(Database, true);
        const seed = first.createImport(source);
        seed.insertChannels([channel]);
        seed.insertPrograms([listing]);
        seed.commit();
        first.close();
        const other = new Database(ensureEpgCache(Database, file));
        const writer = new EpgDatabase(Database, true);
        try {
            const refresh = writer.createImport(source);
            refresh.insertChannels([channel]);
            refresh.insertPrograms([listing]);
            let checks = 0;
            refresh.commit(undefined, {
                shouldAbort: () => {
                    if (++checks === 2)
                        other.exec(
                            "UPDATE epg_programs SET description = 'Intervening edit'"
                        );
                    return false;
                },
            });
            expect(
                other
                    .prepare('SELECT description FROM epg_programs')
                    .pluck()
                    .get()
            ).toBeNull();
        } finally {
            writer.close();
            other.close();
        }
    });

    it('reuses a confirmed response only for its own target, archive boundary and exclusive channels', async () => {
        const { $client: catalog } = await initDatabase();
        const db = new Database(ensureEpgCache(Database, file));
        const target = 'https://files.example/tv.xml';
        try {
            db.prepare(
                "INSERT INTO epg_channels(id,display_name,source_url) VALUES('test','Test',?)"
            ).run(source);
            db.prepare(
                "INSERT INTO epg_channel_sources(channel_id,display_name,source_url) VALUES('test','Test',?)"
            ).run(source);
            const seed = new EpgRevalidation(db, source, () => 100);
            seed.receive(target, '"one"');
            seed.save({ totalChannels: 1, totalPrograms: 0 });
            const next = new EpgRevalidation(db, source, () => 100);
            expect(next.ifNoneMatch(source)).toBeUndefined();
            expect(next.ifNoneMatch(target)).toBe('"one"');
            expect(next.canReuse(target, '"other"')).toBe(false);
            expect(next.canReuse(target, '"one"')).toBe(true);
            expect(
                new EpgRevalidation(db, source, () => 200).canReuse(
                    target,
                    '"one"'
                )
            ).toBe(false);
            expect(() => next.confirm(() => false)).toThrow('cancelled');
            expect(
                db
                    .prepare('SELECT write_order FROM epg_channel_sources')
                    .pluck()
                    .get()
            ).toBe(0);
            db.exec(
                "INSERT INTO epg_channel_sources(channel_id,display_name,source_url) VALUES('test','Other','https://other.example/guide')"
            );
            expect(next.canReuse(target, '"one"')).toBe(false);
            const invalid = new EpgRevalidation(db, source, () => 100);
            invalid.receive(target, '*');
            invalid.save({ totalChannels: 1, totalPrograms: 0 });
            expect(
                new EpgRevalidation(db, source, () => 100).ifNoneMatch(target)
            ).toBeUndefined();
        } finally {
            db.close();
        }
        expect(epgReader(catalog)).not.toBe(catalog);
    });

    it('keeps a migrated cache selected when the performance switch changes', async () => {
        const { $client: catalog } = await initDatabase();
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = '1';
        expect(ensureEpgCache(Database, file)).toBe(file);
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = '0';
        const path = ensureEpgCache(Database, file);
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = '1';
        expect(ensureEpgCache(Database, file)).toBe(path);
        expect(epgReader(catalog).name).toBe(path);
    });
});
