/**
 * The single-channel schedule against a real database with the production
 * schema: a long history must not fill the row cap and hide today.
 */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as shared from '@iptvnator/shared/database';

import { EpgGuideQueryService } from './epg-guide-query.service';
import {
    CHANNEL_SCHEDULE_LIMIT,
    CHANNEL_SCHEDULE_PAST_SLOTS,
    EpgQueryService,
} from './epg-query.service';
import { registerEpgTimestampFunction } from '@iptvnator/shared/database/epg-time';
import { searchEpgPrograms } from '../database/operations/epg-search.operations';
import { EpgDatabase } from '../workers/epg-database';

jest.mock('electron', () => ({}));

const SOURCE_URL = 'https://guide.example.com/epg.xml';
const NOW_MS = Date.parse('2026-06-21T12:10:00.000Z');
const SLOT_MS = 30 * 60_000;
/** Slot 0 starts at 12:00 and airs at NOW_MS. */
const FIRST_SLOT_MS = Date.parse('2026-06-21T12:00:00.000Z');

describe('EpgQueryService single-channel schedule window', () => {
    const service = new EpgQueryService(
        '[Test EPG]',
        () => NOW_MS,
        () => shared.getDatabase()
    );
    let dataDirectory: string;

    function refreshChannel(
        sourceUrl: string,
        id: string,
        channelName: string,
        title: string,
        nowMs: number,
        hoursFromNow: number
    ): void {
        const epg = new EpgDatabase(Database);
        try {
            const staged = epg.createImport(sourceUrl);
            const instant = (hours: number) =>
                new Date(nowMs + hours * 3_600_000).toISOString();
            staged.insertChannels([
                {
                    id,
                    displayName: [{ lang: '', value: channelName }],
                    icon: [],
                    url: [],
                },
            ]);
            staged.insertPrograms([
                {
                    channel: id,
                    title: [{ lang: '', value: title }],
                    start: instant(hoursFromNow),
                    stop: instant(hoursFromNow + 2),
                    desc: [],
                    category: [],
                    date: '',
                    episodeNum: [],
                    icon: [],
                    rating: [],
                },
            ]);
            staged.commit();
        } finally {
            epg.close();
        }
    }

    it('prefers the active ID for a shared Unicode display name and still resolves the archive by ID', async () => {
        const source = 'https://guide.example/lineup.xml';
        const otherSource = 'https://guide.example/other-lineup.xml';
        const name = 'Учебный канал';
        const archiveId = 'lineup-archive';
        const activeId = 'lineup-current';
        const nowMs = Date.now();
        const scoped = { sourceUrls: [source], nowMs };
        refreshChannel(source, archiveId, name, 'Previous Bulletin', nowMs, -48);
        for (const channelName of [name, name.toUpperCase()]) {
            refreshChannel(source, activeId, channelName, 'Current Bulletin', nowMs, -1);
            for (const sourceUrls of [[], scoped.sourceUrls]) {
                const options = { sourceUrls, nowMs };
                const metadata = await service.resolveChannelMetadata([name], {
                    sourceUrls,
                });
                expect(metadata[name]?.id).toBe(activeId);
                const current = await service.getCurrentProgramsBatch(
                    [name],
                    options
                );
                expect(current[name]?.title).toBe('Current Bulletin');
                const schedule = await service.getChannelPrograms(name, options);
                expect(schedule.map(({ title }) => title)).toEqual([
                    'Current Bulletin',
                ]);
            }
        }

        refreshChannel(otherSource, archiveId, name, 'Other Source Bulletin', nowMs, -1);
        const current = await service.getCurrentProgramsBatch([name], scoped);
        expect(current[name]?.title).toBe('Current Bulletin');
        const other = await service.getCurrentProgramsBatch([name], {
            sourceUrls: [otherSource],
            nowMs,
        });
        expect(other[name]?.title).toBe('Other Source Bulletin');
        const archive = await service.getChannelPrograms(archiveId, scoped);
        expect(archive.map(({ title }) => title)).toEqual(['Previous Bulletin']);
    });

    it('resolves an archived snapshot name in its source even when another source uses the same ID', async () => {
        const first = 'https://guide.example/north.xml';
        const second = 'https://guide.example/south.xml';
        const sharedId = 'shared-lineup';
        const archiveName = 'Synthetic North';
        const activeName = 'Synthetic South';
        const nowMs = Date.now();
        refreshChannel(first, sharedId, archiveName, 'North Archive', nowMs, -48);
        refreshChannel(second, sharedId, activeName, 'South Live', nowMs, -1);
        refreshChannel(first, 'north-other', 'Synthetic Other', 'Other Bulletin', nowMs, -1);

        const north = { sourceUrls: [first], nowMs };
        const south = { sourceUrls: [second], nowMs };
        expect(await service.resolveChannelMetadata([archiveName], north)).toEqual({
            [archiveName]: { id: sharedId, displayName: archiveName, iconUrl: null },
        });
        const sharedIdAlias = sharedId.toUpperCase();
        const sharedMetadata = await service.resolveChannelMetadata(
            [sharedId, sharedIdAlias],
            { sourceUrls: [first, second] }
        );
        const activeMetadata = {
            id: sharedId,
            displayName: activeName,
            iconUrl: null,
        };
        expect(sharedMetadata).toEqual({
            [sharedId]: activeMetadata,
            [sharedIdAlias]: activeMetadata,
        });
        const archive = await service.getChannelPrograms(archiveName, north);
        expect(archive.map(({ title }) => title)).toEqual(['North Archive']);
        const live = await service.getCurrentProgramsBatch([activeName, archiveName], south);
        expect(live[activeName]?.title).toBe('South Live');
        expect(live[archiveName]).toBeNull();
    });

    it.each(['before', 'after'])(
        'preserves source freshness when the other source refreshes %s the legacy source',
        async (order) => {
            const first = `https://guide.example/legacy-north-${order}.xml`;
            const second = `https://guide.example/legacy-south-${order}.xml`;
            const archiveId = `legacy-lineup-a-${order}`;
            const liveId = `legacy-lineup-z-${order}`;
            const name = `Synthetic Nightline ${order}`;
            const nowMs = Date.now();
            const north = { sourceUrls: [first], nowMs };
            const refreshSouth = () =>
                refreshChannel(second, archiveId, name, 'South Live', nowMs, -1);

            refreshChannel(first, archiveId, name, 'North Archive', nowMs, -48);
            if (order === 'before') refreshSouth();
            const sqlite = new Database(shared.getDatabasePath());
            try {
                // Model a retained programme from before per-source snapshots.
                sqlite
                    .prepare(
                        'DELETE FROM epg_channel_sources WHERE source_url = ? AND channel_id = ?'
                    )
                    .run(first, archiveId);
            } finally {
                sqlite.close();
            }
            refreshChannel(first, liveId, name, 'North Live', nowMs, -1);
            if (order === 'after') refreshSouth();

            const metadata = await service.resolveChannelMetadata([name], north);
            expect(metadata[name]?.id).toBe(liveId);
            const current = await service.getCurrentProgramsBatch([name], north);
            expect(current[name]?.title).toBe('North Live');
            const schedule = await service.getChannelPrograms(name, north);
            expect(schedule.map(({ title }) => title)).toEqual(['North Live']);
            const archive = await service.getChannelPrograms(archiveId, north);
            expect(archive.map(({ title }) => title)).toEqual(['North Archive']);
        }
    );

    function search(term: string, limit = 50) {
        const sqlite = new Database(shared.getDatabasePath());
        try {
            registerEpgTimestampFunction(sqlite);
            return searchEpgPrograms(sqlite, { term, limit });
        } finally {
            sqlite.close();
        }
    }

    /** Slots relative to the airing one: -1 ended at 12:00, 0 airs now. */
    function seedSlots(
        channelId: string,
        from: number,
        to: number,
        slotMs = SLOT_MS
    ): void {
        const seed = new Database(shared.getDatabasePath());

        const insertChannel = seed.prepare(
            'INSERT INTO epg_channels (id, display_name, source_url) VALUES (?, ?, ?)'
        );
        const insertProgram = seed.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
        );
        seed.transaction(() => {
            insertChannel.run(channelId, `Channel ${channelId}`, SOURCE_URL);
            for (let slot = from; slot <= to; slot++) {
                const start = FIRST_SLOT_MS + slot * slotMs;
                insertProgram.run(
                    channelId,
                    new Date(start).toISOString(),
                    new Date(start + slotMs).toISOString(),
                    `Slot ${slot}`,
                    SOURCE_URL
                );
            }
        })();
        seed.close();
    }

    const titles = async (channelId: string) =>
        (
            await service.getChannelPrograms(channelId, {
                sourceUrls: [SOURCE_URL, 'https://guide.example.com/other.xml'],
            })
        ).map(({ title }) => title);

    beforeAll(async () => {
        dataDirectory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-window-'));
        process.env['IPTVNATOR_E2E_DATA_DIR'] = dataDirectory;
        await shared.initDatabase();
        // Two weeks of history at 30 minutes: 672 ended slots, then a day.
        seedSlots('long-history', -672, 47);
        seedSlots('long-future', -10, 1_000);
        seedSlots('weekly-archive', -350, 350);
        seedSlots('offset-window', -420, 420, 2 * 60_000);
        for (const boundary of ['start', 'stop']) {
            seedSlots(`malformed-${boundary}`, 0, 19);
            const malformed = new Database(shared.getDatabasePath());

            const insert = malformed.prepare(
                'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
            );
            malformed.transaction(() => {
                for (let i = 0; i < CHANNEL_SCHEDULE_LIMIT; i++) {
                    const unknown = String(209949010000 + i);
                    insert.run(
                        `malformed-${boundary}`,
                        boundary === 'start'
                            ? unknown
                            : new Date(
                                  FIRST_SLOT_MS - (i + 1) * SLOT_MS
                              ).toISOString(),
                        boundary === 'stop' ? unknown : '2099-01-01T22:00:00Z',
                        `Malformed ${i}`,
                        SOURCE_URL
                    );
                }
            })();
            malformed.close();
        }
        seedSlots('short', -3, 3);
        // Two sources carry the airing slot; one says it already ended.
        const seed = new Database(shared.getDatabasePath());

        seed.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
        ).run(
            'short',
            new Date(FIRST_SLOT_MS).toISOString(),
            new Date(NOW_MS - 60_000).toISOString(),
            'Slot 0',
            'https://guide.example.com/other.xml'
        );
        seed.close();
        seedSlots('split-history', -600, 47);
        seedSlots('mixed-formats', -672, 47);
        seedSlots('fractional-slots', 0, 0);
        seedSlots('legacy-winners', 0, 2);
        seedSlots('invalid-intervals-with-archive', 0, 19);
        seedSlots('invalid-intervals-only', 0, -1);
        seedSlots('search-times', 0, -1);
        seedSlots('search-order', 0, -1);
        seedSlots('compact-archive', 0, -1);
        const split = new Database(shared.getDatabasePath());

        const insert = split.prepare(
            'INSERT INTO epg_programs (channel_id, start, stop, title, source_url) VALUES (?, ?, ?, ?, ?)'
        );
        // Several late-ending copies split the most recent slots across now.
        for (let slot = -12; slot < 0; slot++) {
            insert.run(
                'split-history',
                new Date(FIRST_SLOT_MS + slot * SLOT_MS).toISOString(),
                new Date(NOW_MS + 60_000).toISOString(),
                `Slot ${slot}`,
                'https://guide.example.com/other.xml'
            );
        }
        // An airing event starts before the most recent past slots.
        insert.run(
            'short',
            '2026-06-21T12:15:00+02:00',
            '2026-06-21T15:00:00+02:00',
            'Synthetic Live Event',
            SOURCE_URL
        );
        for (let slot = -100; slot < 40; slot++) {
            const start = FIRST_SLOT_MS + slot * SLOT_MS;
            const offsetStart = new Date(start + 60 * 60_000)
                .toISOString()
                .replace('.000Z', '+01:00');
            insert.run(
                'mixed-formats',
                offsetStart,
                new Date(start + SLOT_MS).toISOString(),
                `Slot ${slot}`,
                'https://guide.example.com/other.xml'
            );
        }
        for (const fraction of ['001', '0019', '002']) {
            insert.run(
                'fractional-slots',
                `2026-06-21T12:00:00.${fraction}Z`,
                '2026-06-21T12:30:00Z',
                'Repeated Title',
                'https://guide.example.com/other.xml'
            );
        }
        for (const [slot, start, stop] of [
            [0, '2026-06-21t13:00:00 +01:00', '2026-06-21t12:31:00 +00:00'],
            [1, '2026-06-21T12:30:00', '2026-06-21T14:01:00+0100'],
            [2, '2026-06-21T13:00:00.000Z', '2026-06-21T13:30:00.0019Z'],
        ]) {
            insert.run(
                'legacy-winners',
                start,
                stop,
                `Slot ${slot}`,
                'https://guide.example.com/other.xml'
            );
        }
        insert.run(
            'legacy-winners',
            '2026-06-21T14:00:00+01:00',
            '2026-06-21T13:30:00.002Z',
            'Slot 2',
            'https://guide.example.com/third.xml'
        );
        for (const [channel, count] of [
            ['invalid-intervals-with-archive', CHANNEL_SCHEDULE_LIMIT],
            ['invalid-intervals-only', 2],
        ] as const) {
            for (let i = 0; i < count; i++) {
                insert.run(
                    channel,
                    '2026-06-21t12:20:00z',
                    i % 2 ? '2026-06-21t12:20:00z' : '2026-06-21t12:15:00z',
                    `Invalid Slot ${i}`,
                    SOURCE_URL
                );
            }
        }
        insert.run(
            'search-times',
            '2026-06-21T11:30:00',
            '2026-06-21T12:15:00Z',
            'Synthetic Search Broadcast',
            SOURCE_URL
        );
        insert.run(
            'search-times',
            '2026-06-21T12:30:00+0100',
            '',
            'Synthetic Search Marker',
            'https://guide.example.com/other.xml'
        );
        for (const [start, stop, title, source] of [
            [
                '2026-06-21 12:00:00 GMT+0200',
                '',
                'Synthetic Dedup Bulletin',
                SOURCE_URL,
            ],
            [
                '2026-06-21T10:00:00Z',
                '2026-06-21T10:30:00Z',
                'Synthetic Dedup Bulletin',
                SOURCE_URL,
            ],
            [
                '2026-06-21T10:00:00Z',
                '',
                'Synthetic Dedup Bulletin',
                'https://guide.example.com/other.xml',
            ],
            [
                '2026-06-21T11:00:00Z',
                '',
                'Synthetic Dedup Follow-up',
                SOURCE_URL,
            ],
        ]) {
            insert.run('search-times', start, stop, title, source);
        }
        insert.run(
            'search-times',
            '2026-02-28T23:45:00Z',
            '2026-02-29T00:15:00Z',
            'Synthetic Rejected End',
            SOURCE_URL
        );
        const searchChannelSnapshot = split.prepare(`
            INSERT INTO epg_channel_sources
                (channel_id, source_url, display_name, updated_at)
            VALUES ('search-times', ?, ?, ?)
        `);
        searchChannelSnapshot.run(
            SOURCE_URL,
            'Synthetic Archived Channel',
            null
        );
        searchChannelSnapshot.run(
            'https://guide.example.com/other.xml',
            'Channel search-times',
            '2026-06-21 12:00:00'
        );
        insert.run(
            'search-order',
            '2026-06-21T11:30:00-01:00',
            '2026-06-21T12:00:00-01:00',
            'Synthetic Order Later',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '2026-06-21T12:00:00',
            '2026-06-21T12:30:00',
            'Synthetic Order Earlier',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '',
            '',
            'Synthetic Order Invalid',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '2026-06-21 05:00:00 EST',
            '2026-06-21 06:30:00 edt',
            'Synthetic Named Earlier',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '2026-06-2103:00:00 EST',
            '2026-06-21 04:00:00 EST',
            'Synthetic Named Invalid',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '2026-06-21T11:00:00.000Z',
            '2026-06-21T11:30:00.000Z',
            'Synthetic Named Later',
            SOURCE_URL
        );
        insert.run(
            'search-order',
            '2026-06-21 11:45:00 GMT+0200',
            '2026-06-21 12:00:00 GMT+0200',
            'Synthetic Legacy Fallback',
            SOURCE_URL
        );
        for (const [start, stop, title] of [
            ['2026-06-21T12:05:00.000Z', '2026-06-21T12:30:00.000Z', 'First'],
            ['2026-06-21T12:05:00.000Z', '2026-06-21T12:30:00.000Z', 'Second'],
            ['\u00a0202606211300 +0100', ' 20260621134500 BST ', 'Compact'],
        ]) {
            insert.run(
                'compact-archive',
                start,
                stop,
                `Synthetic Split ${title}`,
                SOURCE_URL
            );
        }
        for (const [start, title] of [
            ['2026-06-21T12:05:00.250Z', 'Fractional'],
            ['2026-06-21T12:05:00Z', 'Whole'],
        ]) {
            insert.run(
                'compact-archive',
                start,
                '2026-06-21T12:30:00Z',
                `Synthetic UTC Second ${title}`,
                SOURCE_URL
            );
        }
        split.close();
    });

    afterAll(() => {
        shared.closeDatabase();
        delete process.env['IPTVNATOR_E2E_DATA_DIR'];
        rmSync(dataDirectory, { recursive: true, force: true });
    });

    it('collapses equivalent start instants before reserving schedule slots', async () => {
        const rows = await service.getChannelPrograms('mixed-formats');

        expect(rows.map(({ title }) => title)).toEqual(
            Array.from(
                { length: CHANNEL_SCHEDULE_LIMIT },
                (_, i) => `Slot ${i + 48 - CHANNEL_SCHEDULE_LIMIT}`
            )
        );
        const seed = new Database(shared.getDatabasePath());

        try {
            expect(
                seed
                    .prepare(
                        "SELECT COUNT(*) FROM epg_programs WHERE channel_id = 'mixed-formats' AND title = 'Slot 0'"
                    )
                    .pluck()
                    .get()
            ).toBe(2);
        } finally {
            seed.close();
        }
    });

    it('uses the same millisecond slot identity in schedule and guide reads', async () => {
        const guide = new EpgGuideQueryService(service);
        const schedule = await service.getChannelPrograms('fractional-slots');
        const grid = await guide.getProgramsForChannels({
            channelIds: ['fractional-slots'],
            fromMs: FIRST_SLOT_MS,
            toMs: NOW_MS,
        });
        for (const rows of [schedule, grid['fractional-slots']]) {
            expect(
                rows
                    .filter(({ title }) => title === 'Repeated Title')
                    .map(({ start }) => Date.parse(start) - FIRST_SLOT_MS)
            ).toEqual([1, 2]);
        }
    });

    it('returns the latest stop per slot in UTC, including legacy winners', async () => {
        const guide = new EpgGuideQueryService(service);
        const schedule = await service.getChannelPrograms('legacy-winners');
        const grid = await guide.getProgramsForChannels({
            channelIds: ['legacy-winners'],
            fromMs: FIRST_SLOT_MS,
            toMs: FIRST_SLOT_MS + 2 * 60 * 60_000,
        });
        for (const rows of [schedule, grid['legacy-winners']]) {
            expect(rows.map(({ start, stop }) => [start, stop])).toEqual([
                ['2026-06-21T12:00:00.000Z', '2026-06-21T12:31:00.000Z'],
                ['2026-06-21T12:30:00.000Z', '2026-06-21T13:01:00.000Z'],
                ['2026-06-21T13:00:00.000Z', '2026-06-21T13:30:00.002Z'],
            ]);
        }
    });

    it('agrees on coverage and displayed slots at a millisecond boundary', async () => {
        const guide = new EpgGuideQueryService(service);
        const end = Date.parse('2026-06-21T13:30:00.002Z');
        const window = {
            channelIds: ['legacy-winners'],
            fromMs: end - 1,
            toMs: end + 1,
        };
        expect(await guide.getProgramCoverage(window)).toEqual([
            'legacy-winners',
        ]);
        expect(
            (await guide.getProgramsForChannels(window))['legacy-winners'].map(
                ({ stop }) => stop
            )
        ).toEqual(['2026-06-21T13:30:00.002Z']);
        expect(
            await guide.getProgramCoverage({ ...window, fromMs: end })
        ).toEqual([]);
    });

    it('excludes nonpositive intervals from schedule limits and guide coverage', async () => {
        expect(await titles('invalid-intervals-with-archive')).toEqual(
            Array.from({ length: 20 }, (_, i) => `Slot ${i}`)
        );
        const guide = new EpgGuideQueryService(service);
        const window = {
            channelIds: ['invalid-intervals-only'],
            fromMs: FIRST_SLOT_MS,
            toMs: FIRST_SLOT_MS + SLOT_MS,
        };
        expect(await guide.getProgramCoverage(window)).toEqual([]);
        expect(await guide.getProgramsForChannels(window)).toEqual({
            'invalid-intervals-only': [],
        });
    });

    it('returns normalized search times, start-only hits and source channel names', async () => {
        const guide = new EpgGuideQueryService(service);
        const grid = await guide.getProgramsForChannels({
            channelIds: ['search-times'],
            fromMs: FIRST_SLOT_MS,
            toMs: NOW_MS,
        });
        const [broadcast] = grid['search-times'];
        expect(grid['search-times']).toHaveLength(1);
        expect(search('Synthetic Search')).toEqual([
            expect.objectContaining({
                title: broadcast.title,
                start: broadcast.start,
                stop: broadcast.stop,
                channelName: 'Synthetic Archived Channel',
            }),
            expect.objectContaining({
                title: 'Synthetic Search Marker',
                start: '2026-06-21T11:30:00.000Z',
                stop: '',
                channelName: 'Channel search-times',
            }),
        ]);
        expect(search('Synthetic Order', 1)).toEqual([
            expect.objectContaining({
                title: 'Synthetic Order Earlier',
                start: '2026-06-21T12:00:00.000Z',
                channelName: 'Channel search-order',
            }),
        ]);
        expect(search('Synthetic Named', 1)).toEqual([
            expect.objectContaining({
                title: 'Synthetic Named Earlier',
                start: '2026-06-21T10:00:00.000Z',
                stop: '2026-06-21T10:30:00.000Z',
            }),
        ]);
        expect(search('Synthetic Order', 3)).toEqual([
            expect.objectContaining({ title: 'Synthetic Order Earlier' }),
            expect.objectContaining({ title: 'Synthetic Order Later' }),
        ]);
        expect(search('Synthetic Legacy Fallback', 1)).toEqual([
            expect.objectContaining({ start: '2026-06-21T09:45:00.000Z' }),
        ]);
    });

    it('keeps a search hit available with an empty stop when its end fails validation', () => {
        expect(search('Synthetic Rejected End', 1)).toEqual([
            expect.objectContaining({
                start: '2026-02-28T23:45:00.000Z',
                stop: '',
            }),
        ]);
    });

    it('deduplicates equivalent search hits before the limit without combining sources', () => {
        const archivedBulletin = expect.objectContaining({
            title: 'Synthetic Dedup Bulletin',
            stop: '2026-06-21T10:30:00.000Z',
            channelName: 'Synthetic Archived Channel',
        });
        expect(search('Synthetic Dedup', 1)).toEqual([archivedBulletin]);
        expect(search('Synthetic Dedup', 3)).toEqual([
            archivedBulletin,
            expect.objectContaining({
                title: 'Synthetic Dedup Bulletin',
                channelName: 'Channel search-times',
            }),
            expect.objectContaining({ title: 'Synthetic Dedup Follow-up' }),
        ]);
    });

    it('keeps compact XMLTV listings searchable and visible in the guide', async () => {
        const compact = expect.objectContaining({
            title: 'Synthetic Split Compact',
            start: '2026-06-21T12:00:00.000Z',
            stop: '2026-06-21T12:45:00.000Z',
        });
        expect(search('Synthetic Split', 1)).toEqual([compact]);
        expect(search('Synthetic Split', 2)).toEqual([
            compact,
            expect.objectContaining({ title: 'Synthetic Split First' }),
        ]);
        expect(search('Synthetic Split', 3)).toEqual([
            compact,
            expect.objectContaining({ title: 'Synthetic Split First' }),
            expect.objectContaining({ title: 'Synthetic Split Second' }),
        ]);
        expect(search('Synthetic UTC Second', 1)).toEqual([
            expect.objectContaining({
                title: 'Synthetic UTC Second Whole',
                start: '2026-06-21T12:05:00.000Z',
            }),
        ]);
        const guide = new EpgGuideQueryService(service);
        const grid = await guide.getProgramsForChannels({
            channelIds: ['compact-archive'],
            fromMs: FIRST_SLOT_MS,
            toMs: NOW_MS,
        });
        expect(grid['compact-archive'][0]).toEqual(compact);
        expect(
            await guide.getProgramCoverage({
                channelIds: ['compact-archive'],
                fromMs: FIRST_SLOT_MS,
                toMs: FIRST_SLOT_MS + 60_000,
            })
        ).toEqual(['compact-archive']);
    });

    it('keeps today when the history alone exceeds the cap', async () => {
        const result = await titles('long-history');

        expect(result).toHaveLength(CHANNEL_SCHEDULE_LIMIT);
        expect(result).toContain('Slot 0');
        expect(result.at(-1)).toBe('Slot 47');
        // The nearest past fills what the 48 upcoming slots leave.
        expect(result[0]).toBe(`Slot ${48 - CHANNEL_SCHEDULE_LIMIT}`);
    });

    it('keeps the past slots for catch-up when the future is long', async () => {
        const result = await titles('long-future');

        expect(result).toHaveLength(CHANNEL_SCHEDULE_LIMIT);
        expect(result.slice(0, 11)).toEqual(
            Array.from({ length: 11 }, (_, i) => `Slot ${i - 10}`)
        );
        expect(result.at(-1)).toBe(`Slot ${CHANNEL_SCHEDULE_LIMIT - 11}`);
        expect(CHANNEL_SCHEDULE_PAST_SLOTS).toBeGreaterThan(10);
    });

    it.each(['start', 'stop'])(
        'retains usable programmes when unsupported %s times would fill the cap',
        async (boundary) => {
            expect(await titles(`malformed-${boundary}`)).toEqual(
                Array.from({ length: 20 }, (_, i) => `Slot ${i}`)
            );
        }
    );

    it('keeps every advertised catch-up slot while still returning the airing programme', async () => {
        const programmes = await service.getChannelPrograms('weekly-archive', {
            sourceUrls: [SOURCE_URL],
            nowMs: FIRST_SLOT_MS,
            archiveDays: 7,
        });
        const result = programmes.map((programme) => programme.title);

        expect(result.slice(0, 337)).toEqual(
            Array.from({ length: 337 }, (_, i) => `Slot ${i - 336}`)
        );
        expect(result).toContain('Slot 1');
        expect(result).not.toContain('Slot -337');
    });

    it('keeps the currently airing short programme after a 12-hour display correction', async () => {
        const providerNow = NOW_MS - 12 * 60 * 60_000 + 60_000;
        const programmes = await service.getChannelPrograms('offset-window', {
            sourceUrls: [SOURCE_URL],
            nowMs: providerNow,
        });
        expect(programmes).toHaveLength(CHANNEL_SCHEDULE_LIMIT);
        expect(
            programmes.find(
                ({ start, stop }) =>
                    Date.parse(start) <= providerNow &&
                    providerNow < Date.parse(stop)
            )?.title
        ).toBe('Slot -355');
    });

    it('keeps the cap full when sources split a slot across now', async () => {
        const result = await titles('split-history');

        expect(result).toHaveLength(CHANNEL_SCHEDULE_LIMIT);
        expect(new Set(result).size).toBe(CHANNEL_SCHEDULE_LIMIT);
        expect(result[0]).toBe(`Slot ${48 - CHANNEL_SCHEDULE_LIMIT}`);
    });

    it('returns a short schedule whole and in order, a slot the sources split once', async () => {
        expect(await titles('short')).toEqual([
            'Synthetic Live Event',
            ...Array.from({ length: 7 }, (_, i) => `Slot ${i - 3}`),
        ]);
    });
});
