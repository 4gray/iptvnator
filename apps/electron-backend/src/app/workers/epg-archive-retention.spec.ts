import BetterSqlite3 from 'better-sqlite3';
import {
    DEFAULT_EPG_ARCHIVE_RETENTION_DAYS,
    MAX_EPG_ARCHIVE_RETENTION_DAYS,
    resolveEpgArchiveRetentionDays,
} from './epg-archive-retention';
import { programmeChannelIdsSql } from './epg-source-metadata';

type Row = Record<string, unknown>;

interface FakeDatabaseRows {
    tables?: readonly string[];
    sourceRows?: readonly Row[];
    programRows?: readonly Row[];
    channelRows?: readonly Row[];
    aliasRows?: readonly Row[];
    manualRows?: readonly Row[];
    providerMappingRows?: readonly Row[];
    xtreamRows?: readonly Row[];
    m3uRows?: readonly Row[];
}

const ALL_TABLES = [
    'epg_channel_sources',
    'epg_programs',
    'epg_channels',
    'epg_channel_names',
    'epg_channel_mappings',
    'content',
    'categories',
    'playlists',
    'playlist_payloads',
];

function createDatabase(rows: FakeDatabaseRows): BetterSqlite3.Database {
    const tables = new Set(rows.tables ?? ALL_TABLES);
    const rowsFor = (statement: string): readonly Row[] => {
        if (statement.includes('FROM epg_channel_sources'))
            return rows.sourceRows ?? [];
        if (statement.includes('FROM epg_programs'))
            return rows.programRows ?? [];
        if (statement.includes('FROM epg_channels'))
            return rows.channelRows ?? [];
        if (statement.includes('FROM epg_channel_names'))
            return rows.aliasRows ?? [];
        if (statement.includes('FROM epg_channel_mappings'))
            return rows.manualRows ?? [];
        if (statement.includes('FROM content'))
            return rows.providerMappingRows ?? [];
        return [];
    };
    const iterableRowsFor = (statement: string): readonly Row[] => {
        if (statement.includes('FROM content')) return rows.xtreamRows ?? [];
        if (statement.includes('FROM playlists')) return rows.m3uRows ?? [];
        return [];
    };

    return {
        exec: jest.fn(),
        prepare: jest.fn((statement: string) => ({
            get: (table?: string) =>
                statement.includes('pragma_table_list') &&
                table &&
                tables.has(table)
                    ? { 1: 1 }
                    : undefined,
            all: () => rowsFor(statement),
            iterate: function* () {
                yield* iterableRowsFor(statement);
            },
            run: jest.fn(),
        })),
    } as unknown as BetterSqlite3.Database;
}

function sourceRow(): Row {
    return {
        channelId: 'xmltv-main',
        displayName: 'Synthetic Channel',
    };
}

describe('programme channel directory', () => {
    it('seeks each channel once on indexed caches and supports older archives', () => {
        const db = new BetterSqlite3(':memory:');
        try {
            db.exec(`
                CREATE TABLE epg_programs (source_url TEXT, channel_id TEXT NOT NULL, start TEXT, stop TEXT);
                INSERT INTO epg_programs(source_url, channel_id) VALUES
                    ('a','z'),('b','b'),('a','A'),('a','A'),('a','a'),('b','z');
            `);
            const ids = (sourceUrl: string) =>
                db
                    .prepare(programmeChannelIdsSql(db))
                    .pluck()
                    .all({ sourceUrl })
                    .sort();
            expect(ids('a')).toEqual(['A', 'a', 'z']);
            db.exec(
                'CREATE INDEX idx_epg_programs_source_time_range ON epg_programs(source_url,channel_id,start,stop)'
            );
            expect(ids('a')).toEqual(['A', 'a', 'z']);
            expect(ids('b')).toEqual(['b', 'z']);
            expect(ids('missing')).toEqual([]);
            const plan = db
                .prepare<unknown[], { detail: string }>(
                    `EXPLAIN QUERY PLAN ${programmeChannelIdsSql(db)}`
                )
                .all({ sourceUrl: 'a' });
            expect(
                plan.some((row) => row.detail.includes('channel_id>?'))
            ).toBe(true);
        } finally {
            db.close();
        }
    });
});

describe('resolveEpgArchiveRetentionDays', () => {
    it('uses the default when the source has no retained channel directory', () => {
        expect(
            resolveEpgArchiveRetentionDays(createDatabase({}), 'source')
        ).toBe(DEFAULT_EPG_ARCHIVE_RETENTION_DAYS);
    });

    it('uses the longest Xtream or M3U archive window that matches the source', () => {
        const db = createDatabase({
            sourceRows: [sourceRow()],
            manualRows: [
                { channelKey: 'xtream:p:103', epgChannelId: 'xmltv-main' },
                { channelKey: 'manual-m3u', epgChannelId: 'xmltv-main' },
            ],
            xtreamRows: [
                {
                    epgChannelId: 'xmltv-main',
                    title: 'Synthetic Channel',
                    mappingKey: 'xtream:p:101',
                    archiveDays: 14,
                },
                {
                    epgChannelId: '',
                    title: 'Synthetic Channel HD',
                    mappingKey: 'xtream:p:102',
                    archiveDays: 16,
                },
                {
                    epgChannelId: 'not-in-feed',
                    title: 'Other',
                    mappingKey: 'xtream:p:103',
                    archiveDays: 20,
                },
                {
                    epgChannelId: 'other',
                    title: 'Other',
                    mappingKey: 'xtream:p:104',
                    archiveDays: 25,
                },
            ],
            m3uRows: [
                { tvgId: 'xmltv-main', catchupDays: '12' },
                {
                    tvgId: '',
                    tvgName: 'Synthetic Channel',
                    name: 'Other',
                    catchupDays: '13',
                },
                {
                    tvgId: '',
                    tvgName: 'manual-m3u',
                    name: '',
                    catchupDays: '18',
                },
                {
                    tvgId: '',
                    tvgName: '',
                    name: 'Unmatched',
                    catchupDays: '60',
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(20);
    });

    it('matches provider channels through secondary XMLTV display-name aliases', () => {
        const db = createDatabase({
            sourceRows: [
                { channelId: 'xmltv-main', displayName: 'Primary XMLTV Name' },
            ],
            aliasRows: [
                {
                    channelId: 'xmltv-main',
                    displayName: 'Synthetic Channel',
                },
            ],
            xtreamRows: [
                {
                    epgChannelId: '',
                    title: 'Synthetic Channel HD',
                    mappingKey: '',
                    archiveDays: 16,
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(16);
    });

    it('applies provider-id mapping fallback to sibling Xtream streams', () => {
        const db = createDatabase({
            sourceRows: [sourceRow()],
            manualRows: [
                { channelKey: 'xtream:p:110', epgChannelId: 'xmltv-main' },
            ],
            providerMappingRows: [
                {
                    providerChannelId: 'shared-provider-id',
                    epgChannelId: 'xmltv-main',
                },
            ],
            xtreamRows: [
                {
                    epgChannelId: 'shared-provider-id',
                    title: 'Unmatched Short',
                    mappingKey: 'xtream:p:110',
                    archiveDays: 14,
                },
                {
                    epgChannelId: 'shared-provider-id',
                    title: 'Unmatched Long',
                    mappingKey: 'xtream:p:111',
                    archiveDays: 18,
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(18);
    });

    it('ignores blank directory rows, mappings, and M3U keys', () => {
        const db = createDatabase({
            sourceRows: [{ channelId: '', displayName: '' }],
            manualRows: [
                { channelKey: null, epgChannelId: 'xmltv-main' },
                { channelKey: 'provider-key', epgChannelId: null },
            ],
            m3uRows: [{ catchupDays: '20' }],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(
            DEFAULT_EPG_ARCHIVE_RETENTION_DAYS
        );
    });

    it('caps provider archive windows at the bounded maximum', () => {
        const db = createDatabase({
            sourceRows: [sourceRow()],
            xtreamRows: [
                {
                    epgChannelId: 'xmltv-main',
                    title: '',
                    mappingKey: '',
                    archiveDays: 45,
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(
            MAX_EPG_ARCHIVE_RETENTION_DAYS
        );
    });

    it('reads M3U legacy archive fallbacks without external payloads', () => {
        const db = createDatabase({
            tables: ALL_TABLES.filter((table) => table !== 'playlist_payloads'),
            sourceRows: [sourceRow()],
            m3uRows: [
                {
                    tvgId: '',
                    tvgName: 'Synthetic Channel',
                    name: 'Other',
                    timeshift: '9',
                },
                {
                    tvgId: '',
                    tvgName: '',
                    name: 'Synthetic Channel',
                    tvgRec: '8',
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(9);
    });

    it('keeps the default for invalid or unmatched archive metadata', () => {
        const db = createDatabase({
            sourceRows: [sourceRow()],
            xtreamRows: [
                {
                    epgChannelId: 'xmltv-main',
                    title: '',
                    mappingKey: '',
                    archiveDays: 'not-a-number',
                },
            ],
            m3uRows: [
                {
                    tvgId: '',
                    tvgName: '',
                    name: 'Unmatched',
                    catchupDays: '60',
                },
            ],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(
            DEFAULT_EPG_ARCHIVE_RETENTION_DAYS
        );
    });

    it('keeps the default when provider catalog tables are unavailable', () => {
        const db = createDatabase({
            tables: [
                'epg_channel_sources',
                'epg_programs',
                'epg_channels',
                'epg_channel_mappings',
            ],
            sourceRows: [sourceRow()],
        });

        expect(resolveEpgArchiveRetentionDays(db, 'source')).toBe(
            DEFAULT_EPG_ARCHIVE_RETENTION_DAYS
        );
    });
});
