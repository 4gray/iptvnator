import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { EpgDatabase } from '../epg-database';
import { StreamingEpgParser } from '@iptvnator/shared/epg-parser';

export interface EpgArchiveRetentionResult {
    xtreamTitles: string[];
    m3uTitles: string[];
    cappedTitles: string[];
    manualTitles: string[];
    defaultTitles: string[];
    shortTitles: string[];
    nameTitles: string[];
    providerFallbackTitles: string[];
}

const NOW = Date.parse('2026-12-03T12:00:00Z');

function xmltvDate(date: Date): string {
    const iso = date.toISOString();
    return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)} +0000`;
}

function isoDaysAgo(days: number, hour = 12): string {
    const date = new Date(NOW - days * 24 * 60 * 60 * 1000);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
}

function sourceXml(channelIds: readonly string[]): string {
    const channels = channelIds
        .map(
            (id) =>
                `<channel id="${id}"><display-name>${id}</display-name></channel>`
        )
        .join('');
    const start = xmltvDate(new Date(NOW + 22 * 60 * 60 * 1000));
    const stop = xmltvDate(new Date(NOW + 23 * 60 * 60 * 1000));
    const programmes = channelIds
        .map(
            (id) =>
                `<programme start="${start}" stop="${stop}" channel="${id}"><title>current ${id}</title></programme>`
        )
        .join('');
    return `<?xml version="1.0" encoding="UTF-8"?><tv>${channels}${programmes}</tv>`;
}

function importXml(sourceUrl: string, xml: string): void {
    const epgDb = new EpgDatabase(BetterSqlite3);
    try {
        const staging = epgDb.createImport(sourceUrl);
        const parser = new StreamingEpgParser(
            (channels) => staging.insertChannels(channels),
            (programmes) => staging.insertPrograms(programmes),
            () => undefined
        );
        parser.write(xml);
        parser.finish();
        staging.commit();
    } finally {
        epgDb.close();
    }
}

function archiveTitles(
    sqlite: BetterSqlite3.Database,
    sourceUrl: string
): string[] {
    return (
        sqlite
            .prepare(
                `SELECT title FROM epg_programs
                 WHERE source_url = ? AND title LIKE 'archive:%'
                 ORDER BY title`
            )
            .all(sourceUrl) as { title: string }[]
    ).map(({ title }) => title);
}

const SOURCES = {
    xtream: 'https://epg.example.invalid/xtream.xml',
    m3u: 'https://epg.example.invalid/m3u.xml',
    capped: 'https://epg.example.invalid/capped.xml',
    manual: 'https://epg.example.invalid/manual.xml',
    fallback: 'https://epg.example.invalid/default.xml',
    short: 'https://epg.example.invalid/short.xml',
    name: 'https://epg.example.invalid/name.xml',
    providerFallback: 'https://epg.example.invalid/provider-fallback.xml',
} as const;

type SourceKey = keyof typeof SOURCES;

function seedProviderCatalog(sqlite: BetterSqlite3.Database): void {
    sqlite
        .prepare(
            `INSERT INTO playlists (id, name, type, payload)
             VALUES ('synthetic-xtream', 'Synthetic Xtream', 'xtream', NULL),
                    ('synthetic-m3u', 'Synthetic M3U', 'm3u-url', NULL),
                    ('synthetic-invalid-m3u', 'Synthetic Invalid M3U', 'm3u-url', 'not json')`
        )
        .run();
    sqlite
        .prepare(
            `INSERT INTO playlist_payloads (playlist_id, payload) VALUES (?, ?)`
        )
        .run(
            'synthetic-m3u',
            JSON.stringify({
                playlist: {
                    items: [
                        {
                            name: 'M3U Archive',
                            url: 'https://streams.example.invalid/archive.m3u8',
                            tvg: {
                                id: 'm3u-archive',
                                name: '',
                                url: '',
                                logo: '',
                                rec: '',
                            },
                            timeshift: '',
                            catchup: { days: '12' },
                        },
                        {
                            name: 'M3U Huge Archive',
                            url: 'https://streams.example.invalid/huge.m3u8',
                            tvg: {
                                id: 'm3u-huge',
                                name: '',
                                url: '',
                                logo: '',
                                rec: '',
                            },
                            timeshift: '',
                            catchup: { days: '60' },
                        },
                        {
                            name: 'M3U Manual Archive',
                            url: 'https://streams.example.invalid/manual.m3u8',
                            tvg: {
                                id: '',
                                name: '',
                                url: '',
                                logo: '',
                                rec: '',
                            },
                            timeshift: '',
                            catchup: { days: '18' },
                        },
                        {
                            name: 'M3U Plain',
                            url: 'https://streams.example.invalid/plain.m3u8',
                            tvg: {
                                id: 'm3u-plain',
                                name: '',
                                url: '',
                                logo: '',
                                rec: '',
                            },
                            timeshift: '',
                        },
                    ],
                },
            })
        );

    sqlite
        .prepare(
            `INSERT INTO categories (playlist_id, name, type, xtream_id)
             VALUES ('synthetic-xtream', 'Synthetic Live', 'live', 1)`
        )
        .run();
    const insertContent = sqlite.prepare(
        `INSERT INTO content (
             category_id, title, epg_channel_id, tv_archive,
             tv_archive_duration, xtream_id, type
         ) VALUES (1, ?, ?, ?, ?, ?, 'live')`
    );
    insertContent.run('Xtream Archive', 'xtream-archive', 1, 14, 101);
    insertContent.run('Xtream Huge Archive', 'xtream-huge', 1, 45, 102);
    insertContent.run('Xtream Manual Archive', 'not-in-feed', 1, 20, 103);
    insertContent.run('Xtream Short Archive', 'xtream-short', 1, 5, 104);
    insertContent.run('Xtream Name Fallback HD', '', 1, 16, 105);
    insertContent.run('Xtream Shared Short', 'shared-provider-id', 1, 14, 106);
    insertContent.run('Xtream Shared Long', 'shared-provider-id', 1, 19, 107);
    insertContent.run('Xtream Disabled Archive', 'xtream-disabled', 0, 25, 108);

    const insertMapping = sqlite.prepare(
        `INSERT INTO epg_channel_mappings (channel_key, epg_channel_id, playlist_id)
         VALUES (?, ?, ?)`
    );
    insertMapping.run(
        'xtream:synthetic-xtream:103',
        'manual-xtream.xmltv',
        'synthetic-xtream'
    );
    insertMapping.run(
        'xtream:synthetic-xtream:106',
        'manual-shared.xmltv',
        'synthetic-xtream'
    );
    insertMapping.run(
        'M3U Manual Archive',
        'manual-m3u.xmltv',
        'synthetic-m3u'
    );
}

function seedSourceChannels(sqlite: BetterSqlite3.Database): void {
    const channelSources: [SourceKey, string][] = [
        ['xtream', 'xtream-archive'],
        ['m3u', 'm3u-archive'],
        ['capped', 'xtream-huge'],
        ['capped', 'm3u-huge'],
        ['manual', 'manual-xtream.xmltv'],
        ['manual', 'manual-m3u.xmltv'],
        ['fallback', 'm3u-plain'],
        ['short', 'xtream-short'],
        ['name', 'xmltv-name-channel'],
        ['providerFallback', 'manual-shared.xmltv'],
    ];
    const insertChannel = sqlite.prepare(
        `INSERT INTO epg_channels (id, display_name, source_url)
         VALUES (?, ?, ?)`
    );
    const insertChannelSource = sqlite.prepare(
        `INSERT INTO epg_channel_sources (channel_id, source_url, display_name)
         VALUES (?, ?, ?)`
    );
    const insertChannelName = sqlite.prepare(
        `INSERT INTO epg_channel_names (channel_id, source_url, display_name)
         VALUES (?, ?, ?)`
    );
    for (const [sourceKey, channelId] of channelSources) {
        insertChannel.run(channelId, channelId, SOURCES[sourceKey]);
        insertChannelSource.run(channelId, SOURCES[sourceKey], channelId);
        if (sourceKey === 'name') {
            insertChannelName.run(
                channelId,
                SOURCES[sourceKey],
                'xtream name fallback'
            );
        }
    }
}

function seedArchiveProgrammes(sqlite: BetterSqlite3.Database): void {
    const insertProgramme = sqlite.prepare(
        `INSERT INTO epg_programs (channel_id, start, stop, title, source_url)
         VALUES (?, ?, ?, ?, ?)`
    );
    const seedPair = (
        sourceKey: SourceKey,
        channelId: string,
        insideDays: number,
        outsideDays: number
    ) => {
        const sourceUrl = SOURCES[sourceKey];
        insertProgramme.run(
            channelId,
            isoDaysAgo(insideDays),
            isoDaysAgo(insideDays, 13),
            `archive:${sourceKey}:inside`,
            sourceUrl
        );
        insertProgramme.run(
            channelId,
            isoDaysAgo(outsideDays),
            isoDaysAgo(outsideDays, 13),
            `archive:${sourceKey}:outside`,
            sourceUrl
        );
    };
    seedPair('xtream', 'xtream-archive', 13, 15);
    seedPair('m3u', 'm3u-archive', 11, 13);
    seedPair('capped', 'xtream-huge', 29, 31);
    seedPair('manual', 'manual-xtream.xmltv', 19, 21);
    seedPair('fallback', 'm3u-plain', 6, 8);
    seedPair('short', 'xtream-short', 4, 6);
    seedPair('name', 'xmltv-name-channel', 15, 17);
    seedPair('providerFallback', 'manual-shared.xmltv', 18, 20);
}

function refreshSources(): void {
    importXml(SOURCES.xtream, sourceXml(['xtream-archive']));
    importXml(SOURCES.m3u, sourceXml(['m3u-archive']));
    importXml(SOURCES.capped, sourceXml(['xtream-huge', 'm3u-huge']));
    importXml(
        SOURCES.manual,
        sourceXml(['manual-xtream.xmltv', 'manual-m3u.xmltv'])
    );
    importXml(SOURCES.fallback, sourceXml(['m3u-plain']));
    importXml(SOURCES.short, sourceXml(['xtream-short']));
    importXml(SOURCES.name, sourceXml(['xmltv-name-channel']));
    importXml(SOURCES.providerFallback, sourceXml(['manual-shared.xmltv']));
}

function readResults(
    sqlite: BetterSqlite3.Database
): EpgArchiveRetentionResult {
    return {
        xtreamTitles: archiveTitles(sqlite, SOURCES.xtream),
        m3uTitles: archiveTitles(sqlite, SOURCES.m3u),
        cappedTitles: archiveTitles(sqlite, SOURCES.capped),
        manualTitles: archiveTitles(sqlite, SOURCES.manual),
        defaultTitles: archiveTitles(sqlite, SOURCES.fallback),
        shortTitles: archiveTitles(sqlite, SOURCES.short),
        nameTitles: archiveTitles(sqlite, SOURCES.name),
        providerFallbackTitles: archiveTitles(sqlite, SOURCES.providerFallback),
    };
}

/** Synthetic provider metadata drives a synthetic XMLTV refresh through real SQLite. */
export function runEpgArchiveRetentionScenario(): EpgArchiveRetentionResult {
    const tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'iptvnator-epg-retention-')
    );
    const originalDataDir = process.env['IPTVNATOR_E2E_DATA_DIR'];
    process.env['IPTVNATOR_E2E_DATA_DIR'] = tempDir;
    const sqlite = new BetterSqlite3(getIptvnatorDatabasePath());

    try {
        sqlite.pragma('journal_mode = WAL');
        __databaseConnectionTestHooks.createTables(sqlite);
        seedProviderCatalog(sqlite);
        seedSourceChannels(sqlite);
        seedArchiveProgrammes(sqlite);
        refreshSources();
        return readResults(sqlite);
    } finally {
        sqlite.close();
        if (originalDataDir === undefined) {
            delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        } else {
            process.env['IPTVNATOR_E2E_DATA_DIR'] = originalDataDir;
        }
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
