import Database from 'better-sqlite3';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import {
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
} from '@iptvnator/shared/database/epg-cache';
import { EpgImportStaging } from './epg-import-staging';
import {
    clearAllEpgData,
    clearEpgSource,
    createOptionalEpgGunzip,
    CREATE_EPG_VALIDATORS,
    EpgImportCancelledError,
    EpgImportWriter,
    type EpgImportOptions,
    runEpgImport,
} from './index';

const url = 'https://guide.test/one.xml.gz';
const other = 'https://guide.test/two.xml';
const channel =
    '<channel id="station"><display-name>Local</display-name></channel>';
const programme =
    '<programme channel="station" start="20990101000000 +0000" stop="20990101003000 +0000"><title>Night</title></programme>';
const xml = '<tv>' + channel + programme + '</tv>';
const tag = '"version-a"';
const counts = { totalChannels: 1, totalPrograms: 1 };

describe('shared XMLTV import with a caller-owned SQLite connection', () => {
    let db: Database.Database;
    let writer: EpgImportWriter;

    beforeEach(() => {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
        });
        db = new Database(':memory:');
        for (const sql of [
            ...EPG_CACHE_SCHEMA,
            ...EPG_CACHE_SOURCE_INDEXES,
            CREATE_EPG_VALIDATORS,
        ])
            db.exec(sql);
        writer = new EpgImportWriter(db, { httpCache: true });
    });

    afterEach(() => {
        db.close();
        jest.restoreAllMocks();
    });

    function run(overrides: Partial<EpgImportOptions> = {}) {
        return runEpgImport({
            writer,
            url,
            openSource: async (validation) => {
                validation?.receive(url, tag);
                return Readable.from([xml]);
            },
            ...overrides,
        });
    }

    function titles() {
        return db
            .prepare('SELECT title FROM epg_programs ORDER BY id')
            .pluck()
            .all();
    }

    it.each(['0', '1'])(
        'bounds staged batches without extra progress events (fast import disabled=%s)',
        async (disabled) => {
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = disabled;
            const insert = jest.spyOn(
                EpgImportStaging.prototype,
                'insertPrograms'
            );
            const progress: number[] = [];
            const guide = '<tv>' + channel + programme.repeat(1500) + '</tv>';
            const stats = await run({
                openSource: async () => Readable.from([guide]),
                onProgress: ({ totalPrograms }) => progress.push(totalPrograms),
            });

            expect(insert.mock.calls.map(([rows]) => rows.length)).toEqual(
                disabled === '1' ? [1000, 500] : [500, 500, 500]
            );
            expect(progress).toEqual([0, 1000, 1500]);
            expect(stats.totalPrograms).toBe(1);
            expect(titles()).toEqual(['Night']);
        }
    );

    it('keeps the live guide on malformed XML after early staging', async () => {
        db.prepare(
            "INSERT INTO epg_channels(id, display_name, source_url) VALUES ('station', 'Local', ?)"
        ).run(url);
        db.prepare(
            `INSERT INTO epg_programs(channel_id, start, stop, title, source_url)
             VALUES ('station', '2099-01-01T00:00:00.000Z', '', 'Night', ?)`
        ).run(url);
        const next = programme.replace('Night', 'Day &amp; Evening');
        const broken = '<tv>' + channel + next.repeat(501) + '<unexpected>';
        await expect(
            run({ openSource: async () => Readable.from([broken]) })
        ).rejects.toThrow('unclosed tag: unexpected');
        expect(
            db
                .prepare('SELECT title FROM temp.epg_import_programmes')
                .pluck()
                .all()
        ).toEqual(['Day & Evening']);
        expect(titles()).toEqual(['Night']);
    });

    it('parses split UTF-8, mixed CDATA and ordinary text, and waits to publish deduplicated rows', async () => {
        const input = Buffer.from(
            '<tv>' +
                channel +
                programme +
                programme +
                programme
                    .replace(/20990101/g, '20990102')
                    .replace('Night', 'Film <![CDATA[🎥 & ]]>&amp; TV') +
                '</tv>'
        );
        const events: string[] = [];
        const onProgress = jest.fn();
        const stats = await run({
            openSource: async (validation) => {
                validation?.receive(url, tag);
                const split = input.indexOf('🎥') + 1;
                return Readable.from([
                    input.subarray(0, split),
                    input.subarray(split),
                ]);
            },
            onProgress,
            waitForWriter: async () => {
                events.push('wait');
                expect(db.inTransaction).toBe(false);
                expect(titles()).toEqual([]);
            },
            onCommitStart: (saving, remote) => {
                expect(saving.totalPrograms).toBe(2);
                expect(remote).toBe(true);
                events.push('publish');
            },
            tryEnterCommit: () => {
                events.push('commit');
                expect(db.inTransaction).toBe(true);
                expect(writer.revalidation(url)?.ifNoneMatch(url)).toBe(tag);
                return true;
            },
        });
        expect(events).toEqual(['wait', 'publish', 'commit']);
        expect(onProgress).toHaveBeenLastCalledWith({
            totalChannels: 1,
            totalPrograms: 3,
        });
        expect(stats).toEqual({ totalChannels: 1, totalPrograms: 2 });
        expect(titles()).toEqual(['Night', 'Film 🎥 & & TV']);
        expect(db.pragma('foreign_key_check')).toEqual([]);
    });

    it('leaves the connection with its caller after gzip and both clear operations', async () => {
        const source = Readable.from([gzipSync(xml)]).pipe(
            createOptionalEpgGunzip()
        );
        await expect(
            run({
                openSource: async (validation) => {
                    validation?.receive(url, tag);
                    return source;
                },
            })
        ).resolves.toEqual(counts);
        expect(source.destroyed).toBe(true);
        expect(titles()).toEqual(['Night']);
        clearEpgSource(db, '  ' + url + '  ', true);
        expect(titles()).toEqual([]);
        expect(writer.revalidation(url)?.ifNoneMatch(url)).toBeUndefined();
        db.prepare(
            "INSERT INTO epg_channels(id, display_name,source_url) VALUES ('other','Other',?)"
        ).run(other);
        clearAllEpgData(db, true);
        expect(
            db.prepare('SELECT count(*) FROM epg_channels').pluck().get()
        ).toBe(0);
        expect(db.open).toBe(true);
    });

    it.each(['cancel', 'denied', 'exception'])(
        'rolls back publication and validators on %s',
        async (mode) => {
            db.exec(
                "INSERT INTO epg_channels(id, display_name, source_url) VALUES ('old','Old','previous')"
            );
            const pending = run({
                shouldAbort: () => mode === 'cancel',
                tryEnterCommit: () => {
                    if (mode === 'exception') throw new Error('lost writer');
                    return false;
                },
            });
            if (mode === 'exception')
                await expect(pending).rejects.toThrow('lost writer');
            else
                await expect(pending).rejects.toBeInstanceOf(
                    EpgImportCancelledError
                );
            expect(db.inTransaction).toBe(false);
            expect(titles()).toEqual([]);
            expect(
                db.prepare('SELECT id FROM epg_channels').pluck().all()
            ).toEqual(['old']);
            expect(writer.revalidation(url)?.ifNoneMatch(url)).toBeUndefined();
        }
    );

    it.each([true, false])(
        'confirms a reusable response without creating staging tables (allow commit %s)',
        async (allow) => {
            db.prepare(
                "INSERT INTO epg_channels(id,display_name,source_url) VALUES ('s','S',?)"
            ).run(url);
            db.prepare(
                "INSERT INTO epg_channel_sources(channel_id,source_url,display_name) VALUES ('s',?,'S')"
            ).run(url);
            const initial = writer.revalidation(url)!;
            initial.receive(url, tag);
            initial.save(counts);
            const pending = run({
                openSource: async (validation) => {
                    expect(validation?.canReuse(url, tag)).toBe(true);
                    return undefined;
                },
                tryEnterCommit: () => allow,
            });
            if (allow) await expect(pending).resolves.toEqual(counts);
            else
                await expect(pending).rejects.toBeInstanceOf(
                    EpgImportCancelledError
                );
            expect(
                db
                    .prepare('SELECT write_order FROM epg_channel_sources')
                    .pluck()
                    .get()
            ).toBe(Number(allow));
            expect(
                db
                    .prepare(
                        "SELECT name FROM temp.sqlite_schema WHERE name='epg_import_channels'"
                    )
                    .all()
            ).toEqual([]);
        }
    );

    it.each(['<tv/>', xml.slice(0, -5), xml.replace('</title>', '</bad>')])(
        'rejects empty or incomplete XML without publishing',
        async (input) => {
            const source = Readable.from([input]);
            await expect(
                run({ openSource: async () => source })
            ).rejects.toThrow();
            expect(source.destroyed).toBe(true);
            expect(titles()).toEqual([]);
            expect(
                db.prepare('SELECT count(*) FROM epg_channels').pluck().get()
            ).toBe(0);
        }
    );

    it('rejects premature stream close even after a complete XML document', async () => {
        const source = new Readable({
            read() {
                this.push(xml);
                this.destroy();
            },
        });
        await expect(run({ openSource: async () => source })).rejects.toThrow(
            'closed before end'
        );
        expect(titles()).toEqual([]);
    });

    it('does not silently treat an absent local stream as an HTTP 304', async () => {
        await expect(
            run({ url: 'guide.xml', openSource: async () => undefined })
        ).rejects.toThrow('Missing EPG response');
    });
});
