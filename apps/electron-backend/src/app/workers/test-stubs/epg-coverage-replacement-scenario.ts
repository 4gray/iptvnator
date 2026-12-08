import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { __databaseConnectionTestHooks } from '@iptvnator/shared/database';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { EpgDatabase } from '../epg-database';
import {
    parseXmltvDate,
    type ParsedChannel,
    type ParsedProgram,
} from '../epg-streaming-parser';

type ProgrammeRow = { start: string; stop: string; title: string };

export interface EpgCoverageReplacementResult {
    revisedRows: ProgrammeRow[];
    revisedOverlapCount: number;
    forwardOnlyRows: ProgrammeRow[];
    zoneLessRows: ProgrammeRow[];
    sparseRows: ProgrammeRow[];
    sourceBRows: ProgrammeRow[];
    orphanRows: ProgrammeRow[];
    gapTitles: string[][];
    precisionTitles: string[];
    invalidTitles: string[];
    duplicateTitles: string[];
    legacyTitles: string[];
    repeatKeptProgrammeIds: boolean;
    ftsIntegrityOk: boolean;
}

function makeChannel(id: string): ParsedChannel {
    return {
        id,
        displayName: [{ lang: '', value: id }],
        icon: [],
        url: [],
    };
}

function makeProgram(
    channel: string,
    start: string,
    stop: string,
    title: string
): ParsedProgram {
    return {
        channel,
        start,
        stop,
        title: [{ lang: '', value: title }],
        desc: [],
        category: [],
        date: '',
        icon: [],
        rating: [],
        episodeNum: [],
    };
}

function runImport(
    sourceUrl: string,
    channels: ParsedChannel[],
    programmes: ParsedProgram[]
): void {
    const epgDb = new EpgDatabase(BetterSqlite3);
    try {
        const staging = epgDb.createImport(sourceUrl);
        staging.insertChannels(channels);
        staging.insertPrograms(programmes);
        staging.commit();
    } finally {
        epgDb.close();
    }
}

/**
 * Verifies against a real SQLite database (under Electron's ABI) that
 * refreshing an XMLTV feed replaces covered historical windows per channel
 * while preserving forward-only archives, sparse gaps, other sources, and FTS.
 */
export function runEpgCoverageReplacementScenario(): EpgCoverageReplacementResult {
    const utcDay = new Date();
    utcDay.setUTCHours(0, 0, 0, 0);
    const daysAgoIso = (
        daysAgo: number,
        hour: number,
        minute = 0,
        ms = true
    ) => {
        const date = new Date(utcDay);
        date.setUTCDate(date.getUTCDate() - daysAgo);
        date.setUTCHours(hour, minute);
        const iso = date.toISOString();
        return ms ? iso : iso.replace('.000Z', 'Z');
    };
    const tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'iptvnator-epg-coverage-')
    );
    const originalDataDir = process.env['IPTVNATOR_E2E_DATA_DIR'];
    process.env['IPTVNATOR_E2E_DATA_DIR'] = tempDir;

    const sqlite = new BetterSqlite3(getIptvnatorDatabasePath());

    try {
        sqlite.pragma('journal_mode = WAL');
        for (const sql of __databaseConnectionTestHooks.createTableStatements) {
            if (
                /(?:TABLE|INDEX|TRIGGER) IF NOT EXISTS (?:idx_)?epg_/.test(sql)
            ) {
                sqlite.exec(sql);
            }
        }

        const sourceA = 'https://source-a.example/epg.xml';
        const sourceB = 'https://source-b.example/epg.xml';
        const gaps = [
            { name: 'Small Gap', hours: 12, day: 5 },
            { name: 'Exact Gap', hours: 24, day: 5 },
            { name: 'Long Gap', hours: 25, day: 5 },
            { name: 'Same-Day Gap', hours: 6, day: 0 },
        ];
        const testChannels = [
            ...gaps.map(({ name }) => makeChannel(name)),
            makeChannel('ch-precision'),
            makeChannel('ch-invalid'),
            makeChannel('duplicate'),
            makeChannel('legacy'),
        ];
        const precisionStart = daysAgoIso(2, 17).replace('.000Z', '.5009Z');
        const precisionStop = daysAgoIso(2, 17).replace('.000Z', '.750Z');
        const hour = (value: number) => daysAgoIso(2, value);
        const programme = (
            channel: string,
            start: number,
            stop: number,
            title: string,
            day = 2
        ) =>
            makeProgram(
                channel,
                daysAgoIso(day, start),
                daysAgoIso(day, stop),
                title
            );

        // Initial import for source A, including a channel omitted from the next feed.
        runImport(
            sourceA,
            [
                makeChannel('ch-revised'),
                makeChannel('ch-forward'),
                makeChannel('ch-zone-less'),
                makeChannel('ch-sparse'),
                makeChannel('ch-orphan-prev'),
                ...testChannels,
            ],
            [
                programme('duplicate', 11, 12, 'Archived After Correction'),
                ...gaps.map(({ name, day }) =>
                    programme(name, 2, 3, name + ' Archive', day)
                ),
                makeProgram(
                    'ch-precision',
                    daysAgoIso(2, 15),
                    precisionStart,
                    'Exact Boundary'
                ),
                makeProgram(
                    'ch-precision',
                    daysAgoIso(2, 16),
                    precisionStop,
                    'Short Overlap'
                ),
                programme('ch-invalid', 16, 18, 'Valid Archive'),
                // UTC yesterday programmes that will shift & gain an extra show
                makeProgram(
                    'ch-revised',
                    daysAgoIso(1, 17, 37),
                    daysAgoIso(1, 19, 18),
                    'Harbor Forecast'
                ),
                makeProgram(
                    'ch-revised',
                    daysAgoIso(1, 19, 18),
                    daysAgoIso(1, 22, 52),
                    'Orchard Hour'
                ),
                // Forward-only archive ending strictly at today's 00:00:00Z (no .000)
                makeProgram(
                    'ch-forward',
                    daysAgoIso(1, 22, 0, false),
                    daysAgoIso(0, 0, 0, false),
                    'Previous Day Finale'
                ),
                programme('ch-zone-less', 17, 18, 'Earlier Slot'),
                programme('ch-zone-less', 18, 19, 'Original Slot'),
                // Sparse channel cached 5..1 days ago
                programme('ch-sparse', 10, 11, 'Day5 Old', 5),
                programme('ch-sparse', 10, 11, 'Day3 Cached', 3),
                programme('ch-sparse', 10, 11, 'Day1 Cached', 1),
                // Pre-existing channel omitted from next feed's <channel> list
                programme('ch-orphan-prev', 10, 11, 'Kept Archive'),
            ]
        );

        // Write raw cached timestamps that bypass the current import parser.
        const insertOldProgramme = sqlite.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
        );
        const seedCachedProgramme = (
            start: string,
            stop: string,
            title: string,
            channel = 'legacy'
        ) => insertOldProgramme.run(channel, start, stop, title, sourceA);
        seedCachedProgramme(
            hour(11).replace('Z', '+0100'),
            hour(12).replace('Z', '+0100'),
            'Legacy Schedule'
        );
        seedCachedProgramme(
            hour(13).toLowerCase(),
            hour(14).toLowerCase(),
            'Obsolete Lowercase Slot'
        );
        seedCachedProgramme(
            daysAgoIso(1, 15).replace('T', '\t').replace('.000Z', '.0019Z'),
            daysAgoIso(1, 16).replace('T', '\t'),
            'Whitespace Archive'
        );
        for (const [title, start, zone] of [
            ['Named Zone Archive', 17, 'EST'],
            ['Short GMT Offset Archive', 19, 'GMT+1'],
            ['Annotated Zone Archive', 21, 'GMT+0100 (CET) (Winter Schedule)'],
        ] as const) {
            const cachedTime = (hour: number) =>
                daysAgoIso(1, hour, 0, false).replace('T', ' ')
                    .replace('Z', ` ${zone}`);
            seedCachedProgramme(cachedTime(start), cachedTime(start + 1), title);
        }
        seedCachedProgramme(
            hour(8).replace('T', ' ').replace('Z', ' EST'),
            hour(9).replace('T', ' ').replace('Z', ' EST'),
            'Covered Named Zone Slot'
        );
        // SQLite rolls November 31 into December 1, but the cached listing
        // has no valid end and incoming coverage does not reach its start.
        seedCachedProgramme(
            daysAgoIso(3, 9),
            '2026-11-31 13:30:00+00:00',
            'Archive With Invalid End'
        );
        seedCachedProgramme(
            daysAgoIso(8, 23, 30, false).replace('Z', '-01:00'),
            daysAgoIso(8, 23, 45, false).replace('Z', '-01:00'),
            'Inside UTC Retention'
        );
        seedCachedProgramme(
            daysAgoIso(7, 0, 30, false).replace('Z', '+01:00'),
            daysAgoIso(7, 0, 45, false).replace('Z', '+01:00'),
            'Outside UTC Retention'
        );
        seedCachedProgramme(
            'invalid',
            hour(14),
            'Unusable Cached Start',
            'ch-invalid'
        );
        seedCachedProgramme(
            'now',
            hour(14),
            'SQLite Date Keyword',
            'ch-invalid'
        );

        // Second source B shares ch-revised in the same past window.
        runImport(
            sourceB,
            [makeChannel('ch-revised')],
            [programme('ch-revised', 19, 21, 'Source B Show', 1)]
        );

        // Refresh source A:
        // - ch-revised shifts start/stop & inserts an extra show
        // - ch-forward sends only today+future starting at 00:00:00.000Z
        // - ch-sparse revises day -5 and sends today (leaving >24h gap over days -4..-1)
        // - ch-orphan-prev is omitted from <channel> but referenced by an orphan <programme>
        const refreshedChannels = [
            makeChannel('ch-revised'),
            makeChannel('ch-forward'),
            makeChannel('ch-zone-less'),
            makeChannel('ch-sparse'),
            ...testChannels,
        ];
        const refreshedProgrammes = [
            programme('duplicate', 10, 12, 'Corrected Duration'),
            programme('duplicate', 10, 11, 'Corrected Duration'),
            programme('legacy', 10, 11, 'Updated Legacy Schedule'),
            makeProgram(
                'legacy',
                parseXmltvDate(hour(13).toLowerCase()),
                parseXmltvDate(hour(14).toLowerCase()),
                'Lowercase Correction'
            ),
            ...gaps.flatMap(({ name, hours, day }) => [
                // Feed order is intentionally reversed for these channels.
                programme(name, 1 + hours, 2 + hours, 'Right Slot', day),
                programme(name, 0, 1, 'Left Slot', day),
            ]),
            makeProgram(
                'ch-precision',
                parseXmltvDate(
                    precisionStart
                        .replace('17:00:', '18:00:')
                        .replace('Z', '+0100')
                ),
                parseXmltvDate(
                    daysAgoIso(2, 19, 0, false).replace('Z', '+0100')
                ),
                'Subsecond Correction'
            ),
            makeProgram(
                'ch-invalid',
                parseXmltvDate(daysAgoIso(2, 16).replace('Z', ' UNKNOWN')),
                daysAgoIso(2, 18),
                'Unsupported Timestamp'
            ),
            programme('ch-invalid', 17, 17, 'Empty Interval'),
            makeProgram(
                'ch-revised',
                daysAgoIso(1, 17, 30),
                daysAgoIso(1, 19, 10),
                'Harbor Forecast'
            ),
            makeProgram(
                'ch-revised',
                daysAgoIso(1, 19, 10),
                daysAgoIso(1, 20, 47),
                'Orchard Hour'
            ),
            makeProgram(
                'ch-revised',
                daysAgoIso(1, 20, 47),
                daysAgoIso(1, 22, 57),
                'Midnight Workshop'
            ),
            makeProgram(
                'ch-forward',
                daysAgoIso(0, 0, 0, true),
                daysAgoIso(0, 1, 30, true),
                'Morning Preview'
            ),
            makeProgram(
                'ch-zone-less',
                parseXmltvDate(daysAgoIso(2, 18, 0, false).slice(0, -1)),
                parseXmltvDate(daysAgoIso(2, 19, 0, false).slice(0, -1)),
                'Corrected Slot'
            ),
            makeProgram(
                'ch-sparse',
                daysAgoIso(5, 10, 5),
                daysAgoIso(5, 11, 5),
                'Day5 Revised'
            ),
            programme('ch-sparse', 12, 13, 'Today Show', 0),
            makeProgram(
                'ch-orphan-prev',
                daysAgoIso(2, 10, 15),
                daysAgoIso(2, 11, 15),
                'Orphan Ignored'
            ),
        ];
        runImport(sourceA, refreshedChannels, refreshedProgrammes);
        const programmeIds = sqlite.prepare(
            'SELECT id FROM epg_programs ORDER BY id'
        );
        const ids = JSON.stringify(programmeIds.all());
        runImport(sourceA, refreshedChannels, refreshedProgrammes);

        const selectByChannel = sqlite.prepare<[string, string], ProgrammeRow>(
            `SELECT start, stop, title FROM epg_programs
             WHERE source_url = ? AND channel_id = ? ORDER BY start, id`
        );
        const sourceRows = (channel: string) =>
            selectByChannel.all(sourceA, channel);
        const titles = (channel: string) =>
            sourceRows(channel).map(({ title }) => title);
        const overlapRow = sqlite
            .prepare(
                `SELECT COUNT(*) AS count FROM (
                SELECT start, LAG(stop) OVER (ORDER BY start, id) AS prev_stop
                FROM epg_programs WHERE source_url = ? AND channel_id = 'ch-revised'
             ) WHERE prev_stop > start`
            )
            .get(sourceA) as { count: number };

        let ftsIntegrityOk = true;
        try {
            sqlite.exec(
                "INSERT INTO epg_programs_fts(epg_programs_fts, rank) VALUES('integrity-check', 1)"
            );
        } catch {
            ftsIntegrityOk = false;
        }

        return {
            revisedRows: sourceRows('ch-revised'),
            revisedOverlapCount: overlapRow.count,
            forwardOnlyRows: sourceRows('ch-forward'),
            zoneLessRows: sourceRows('ch-zone-less'),
            sparseRows: sourceRows('ch-sparse'),
            sourceBRows: selectByChannel.all(sourceB, 'ch-revised'),
            orphanRows: sourceRows('ch-orphan-prev'),
            gapTitles: gaps.map(({ name }) => titles(name)),
            precisionTitles: titles('ch-precision'),
            invalidTitles: titles('ch-invalid'),
            duplicateTitles: titles('duplicate'),
            legacyTitles: titles('legacy'),
            repeatKeptProgrammeIds: JSON.stringify(programmeIds.all()) === ids,
            ftsIntegrityOk,
        };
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
