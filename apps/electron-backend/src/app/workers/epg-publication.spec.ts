import Database from 'better-sqlite3';
import {
    EPG_CACHE_SCHEMA,
    EPG_CACHE_SOURCE_INDEXES,
} from '@iptvnator/shared/database/epg-cache';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { EpgImportCancelledError } from './epg-cancel-signal';
import { EpgImportStaging } from './epg-import-staging';
import { restoreSurvivingChannelMetadata } from './epg-source-metadata';

describe('EPG publication on a populated guide', () => {
    let db: Database.Database;
    beforeEach(() => {
        jest.replaceProperty(process, 'env', {
            ...process.env,
            IPTVNATOR_DISABLE_EPG_FAST_IMPORT: '0',
            IPTVNATOR_DISABLE_EPG_WAL_TUNING: '0',
        });
        db = new Database(':memory:');
        registerEpgTimestampFunction(db);
        for (const sql of [...EPG_CACHE_SCHEMA, ...EPG_CACHE_SOURCE_INDEXES])
            db.exec(sql);
        db.exec(`
            CREATE TABLE epg_cache_version(version INTEGER PRIMARY KEY);
            INSERT INTO epg_cache_version VALUES (1);
            INSERT INTO epg_channels(id,display_name,source_url) VALUES ('a','Old','one');
            INSERT INTO epg_programs(channel_id,start,stop,title,source_url)
            VALUES ('a','2030-01-01T00:00:00.000Z','','Show','one');
        `);
    });

    afterEach(() => {
        db.close();
        jest.restoreAllMocks();
    });

    function publish(count: number, beforeCommit = () => true) {
        const stage = new EpgImportStaging(db, jest.fn(), jest.fn(), jest.fn());
        db.prepare(
            `
            WITH RECURSIVE ids(i) AS (
                SELECT 1 UNION ALL SELECT i+1 FROM ids WHERE i < ?
            ) INSERT INTO epg_import_programmes(channel_id,start,start_at,stop,title)
              SELECT 'a','2030-01-01T00:00:00.000Z',1893456000,'',i FROM ids
        `
        ).run(count);
        stage.commit(undefined, { onBeforeCommit: beforeCommit });
    }

    function indexes() {
        return db
            .prepare(
                `SELECT name FROM main.sqlite_schema
            WHERE type='index' AND tbl_name='epg_programs' ORDER BY name`
            )
            .pluck()
            .all();
    }

    it.each([true, false])(
        'scopes the larger page cache to publication even on rollback (commit %s)',
        (commit) => {
            db.pragma('main.cache_size = -8192');
            const size = () => db.pragma('main.cache_size', { simple: true });
            const run = () =>
                publish(100_000, () => {
                    expect(size()).toBe(-32768);
                    expect(db.pragma('temp.cache_size', { simple: true })).toBe(
                        -2048
                    );
                    return commit;
                });
            if (commit) run();
            else expect(run).toThrow(EpgImportCancelledError);
            expect(size()).toBe(-8192);
            expect(db.inTransaction).toBe(false);
        }
    );

    it.each([
        ['small XML', 4, -8192],
        ['below the threshold', 99_999, -8192],
        ['custom cache', 100_000, -64000],
        ['legacy catalogue', 100_000, -8192],
        ['disabled fast import', 100_000, -8192],
        ['disabled WAL tuning', 100_000, -8192],
    ] as const)('preserves the page budget for %s', (scenario, total, size) => {
        if (scenario === 'legacy catalogue')
            db.exec('DROP TABLE epg_cache_version');
        if (scenario === 'disabled fast import')
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = '1';
        if (scenario === 'disabled WAL tuning')
            process.env['IPTVNATOR_DISABLE_EPG_WAL_TUNING'] = '1';
        db.pragma(`main.cache_size = ${size}`);
        publish(total, () => {
            expect(db.pragma('main.cache_size', { simple: true })).toBe(size);
            return true;
        });
    });

    const channelIndex = 'idx_epg_programs_channel';
    const sourceIndex = 'idx_epg_programs_source';

    it('retires covered prefixes and still seeks by channel and source', () => {
        const before = indexes();
        publish(10_000);
        expect(indexes()).toEqual(
            before.filter(
                (name) => name !== channelIndex && name !== sourceIndex
            )
        );
        expect(
            db
                .prepare(
                    "EXPLAIN QUERY PLAN SELECT id FROM epg_programs WHERE channel_id='a'"
                )
                .get()
        ).toMatchObject({
            detail: expect.stringContaining('idx_epg_programs_time_range'),
        });
        expect(
            db
                .prepare(
                    "EXPLAIN QUERY PLAN SELECT id FROM epg_programs WHERE source_url='one'"
                )
                .get()
        ).toMatchObject({
            detail: expect.stringContaining(
                'idx_epg_programs_source_time_range'
            ),
        });
        expect(db.pragma('foreign_key_check')).toEqual([]);
    });

    it('rolls the index change back with a cancelled publication', () => {
        const before = indexes();
        let retired = false;
        expect(() =>
            publish(10_000, () => {
                retired = !indexes().includes(channelIndex);
                return false;
            })
        ).toThrow(EpgImportCancelledError);
        expect(retired).toBe(true);
        expect(indexes()).toEqual(before);
    });

    it.each([
        ['small refresh', '', 9999],
        ['legacy catalogue', 'DROP TABLE epg_cache_version', 10_000],
    ] as const)('leaves indexes intact on a %s', (_case, sql, count) => {
        if (sql) db.exec(sql);
        const before = indexes();
        publish(count);
        expect(indexes()).toEqual(before);
    });

    it.each([
        ['missing range index', 'DROP INDEX idx_epg_programs_time_range'],
        [
            'partial range index',
            `DROP INDEX idx_epg_programs_time_range;
            CREATE INDEX idx_epg_programs_time_range ON epg_programs(channel_id, start, stop) WHERE stop<>''`,
        ],
        [
            'unique prefix',
            `DROP INDEX idx_epg_programs_channel;
            CREATE UNIQUE INDEX idx_epg_programs_channel ON epg_programs(channel_id)`,
        ],
    ])(
        'keeps the channel key with a %s, even on an empty guide',
        (_case, sql) => {
            db.exec('DELETE FROM epg_programs');
            db.exec(sql);
            const definitions = () =>
                db
                    .prepare(
                        `SELECT sql FROM sqlite_schema
            WHERE name IN ('idx_epg_programs_channel','idx_epg_programs_time_range') ORDER BY name`
                    )
                    .pluck()
                    .all();
            const before = definitions();
            publish(10_000);
            expect(definitions()).toEqual(before);
            expect(indexes()).not.toContain(sourceIndex);
        }
    );

    it('restores the original indexes on a subsequent import with fast import disabled', () => {
        const before = indexes();
        db.exec(
            'DROP INDEX idx_epg_programs_channel; DROP INDEX idx_epg_programs_source'
        );
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = '1';
        publish(10_000);
        expect(indexes()).toEqual(before);
    });

    it.each(['0', '1'])(
        'selects one coherent snapshot and retains legacy fallbacks (disabled=%s)',
        (disabled) => {
            process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] = disabled;
            db.exec(`
            INSERT INTO epg_channels(id,display_name,source_url)
                VALUES ('b','B','one'),('c','C','one'),('d','D','one');
            INSERT INTO epg_programs(channel_id,start,stop,title,source_url)
                VALUES ('c','2030-01-01T00:00:00.000Z','','Legacy','two');
            INSERT INTO epg_channel_sources VALUES
                ('a','one','Retained',NULL,NULL,NULL,5),
                ('b','one','Expired',NULL,NULL,NULL,4),
                ('b','two','Archived',NULL,NULL,NULL,7),
                ('b','three','Active','art',NULL,'2029-01-02',2),
                ('b','four','Latest',NULL,'link','2029-01-01',3);
        `);
            const prepare = jest.spyOn(db, 'prepare');
            restoreSurvivingChannelMetadata(db, 'one', 0);
            const update = prepare.mock.calls.find(([sql]) =>
                sql.includes('UPDATE epg_channels')
            )?.[0];
            prepare.mockRestore();
            expect(update).toBeDefined();
            const plan = db
                .prepare('EXPLAIN QUERY PLAN ' + update)
                .all({ sourceUrl: 'one', archiveCutoff: 0 }) as {
                detail: string;
            }[];
            expect(
                plan.filter(({ detail }) => detail.includes('SEARCH snapshot '))
            ).toHaveLength(disabled === '1' ? 5 : 1);
            const result = db
                .prepare(
                    'SELECT id,display_name,icon_url,url,updated_at,source_url FROM epg_channels ORDER BY id'
                )
                .raw();
            expect(result.all()).toEqual([
                ['a', 'Retained', null, null, null, 'one'],
                ['b', 'Latest', null, 'link', '2029-01-01', 'four'],
                ['c', 'c', null, null, null, 'two'],
                ['d', 'd', null, null, null, 'one'],
            ]);
            restoreSurvivingChannelMetadata(db, 'one');
            expect(result.get()).toEqual(['a', 'a', null, null, null, 'one']);
        }
    );
});
