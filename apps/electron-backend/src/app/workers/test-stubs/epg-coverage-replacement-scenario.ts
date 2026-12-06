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

export interface EpgCoverageReplacementResult {
    revisedRows: Array<{ start: string; stop: string; title: string }>;
    revisedOverlapCount: number;
    forwardOnlyRows: Array<{ start: string; stop: string; title: string }>;
    zoneLessRows: Array<{ start: string; stop: string; title: string }>;
    sparseRows: Array<{ start: string; stop: string; title: string }>;
    sourceBRows: Array<{ start: string; stop: string; title: string }>;
    orphanRows: Array<{ start: string; stop: string; title: string }>;
    gapTitles: string[][];
    precisionTitles: string[];
    invalidTitles: string[];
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
        const gapDate = (day: number, hour: number) =>
            new Date(
                Date.parse(daysAgoIso(day, 0)) + hour * 3_600_000
            ).toISOString();
        const testChannels = [
            ...gaps.map(({ name }) => makeChannel(name)),
            makeChannel('ch-precision'),
            makeChannel('ch-invalid'),
        ];
        const precisionStart = daysAgoIso(2, 17).replace('.000Z', '.500Z');
        const precisionStop = daysAgoIso(2, 17).replace('.000Z', '.750Z');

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
                ...gaps.map(({ name, day }) =>
                    makeProgram(
                        name,
                        gapDate(day, 2),
                        gapDate(day, 3),
                        name + ' Archive'
                    )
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
                makeProgram(
                    'ch-invalid',
                    daysAgoIso(2, 16),
                    daysAgoIso(2, 18),
                    'Valid Archive'
                ),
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
                makeProgram(
                    'ch-zone-less',
                    daysAgoIso(2, 17),
                    daysAgoIso(2, 18),
                    'Earlier Slot'
                ),
                makeProgram(
                    'ch-zone-less',
                    daysAgoIso(2, 18),
                    daysAgoIso(2, 19),
                    'Original Slot'
                ),
                // Sparse channel cached 5..1 days ago
                makeProgram(
                    'ch-sparse',
                    daysAgoIso(5, 10, 0),
                    daysAgoIso(5, 11, 0),
                    'Day5 Old'
                ),
                makeProgram(
                    'ch-sparse',
                    daysAgoIso(3, 10, 0),
                    daysAgoIso(3, 11, 0),
                    'Day3 Cached'
                ),
                makeProgram(
                    'ch-sparse',
                    daysAgoIso(1, 10, 0),
                    daysAgoIso(1, 11, 0),
                    'Day1 Cached'
                ),
                // Pre-existing channel omitted from next feed's <channel> list
                makeProgram(
                    'ch-orphan-prev',
                    daysAgoIso(2, 10, 0),
                    daysAgoIso(2, 11, 0),
                    'Kept Archive'
                ),
            ]
        );

        // Second source B shares ch-revised in the same past window.
        runImport(
            sourceB,
            [makeChannel('ch-revised')],
            [
                makeProgram(
                    'ch-revised',
                    daysAgoIso(1, 19, 0),
                    daysAgoIso(1, 21, 0),
                    'Source B Show'
                ),
            ]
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
            ...gaps.flatMap(({ name, hours, day }) => [
                // Feed order is intentionally reversed for these channels.
                makeProgram(
                    name,
                    gapDate(day, 1 + hours),
                    gapDate(day, 2 + hours),
                    'Right Slot'
                ),
                makeProgram(
                    name,
                    gapDate(day, 0),
                    gapDate(day, 1),
                    'Left Slot'
                ),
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
                parseXmltvDate(daysAgoIso(2, 16).replace('Z', ' GMT+0000')),
                daysAgoIso(2, 18),
                'Unsupported Timestamp'
            ),
            makeProgram(
                'ch-invalid',
                daysAgoIso(2, 17),
                daysAgoIso(2, 17),
                'Empty Interval'
            ),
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
            makeProgram(
                'ch-sparse',
                daysAgoIso(0, 12, 0),
                daysAgoIso(0, 13, 0),
                'Today Show'
            ),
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

        const selectByChannel = sqlite.prepare(
            `SELECT start, stop, title FROM epg_programs
             WHERE source_url = ? AND channel_id = ? ORDER BY start, id`
        );
        const titles = (channel: string) =>
            (
                selectByChannel.all(sourceA, channel) as Array<{
                    title: string;
                }>
            ).map(({ title }) => title);
        const revisedRows = selectByChannel.all(
            sourceA,
            'ch-revised'
        ) as EpgCoverageReplacementResult['revisedRows'];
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
            revisedRows,
            revisedOverlapCount: overlapRow.count,
            forwardOnlyRows: selectByChannel.all(
                sourceA,
                'ch-forward'
            ) as EpgCoverageReplacementResult['forwardOnlyRows'],
            zoneLessRows: selectByChannel.all(
                sourceA,
                'ch-zone-less'
            ) as EpgCoverageReplacementResult['zoneLessRows'],
            sparseRows: selectByChannel.all(
                sourceA,
                'ch-sparse'
            ) as EpgCoverageReplacementResult['sparseRows'],
            sourceBRows: selectByChannel.all(
                sourceB,
                'ch-revised'
            ) as EpgCoverageReplacementResult['sourceBRows'],
            orphanRows: selectByChannel.all(
                sourceA,
                'ch-orphan-prev'
            ) as EpgCoverageReplacementResult['orphanRows'],
            gapTitles: gaps.map(({ name }) => titles(name)),
            precisionTitles: titles('ch-precision'),
            invalidTitles: titles('ch-invalid'),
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
