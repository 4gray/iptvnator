import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    epgStartInstant,
    hasEpgStartSearchIndex,
    prepareSmallEpgStartSearchIndex,
} from './epg-start-index';
import {
    epgSqlTimestamp,
    parseXmltvDate,
    registerEpgChannelKeyFoldFunction,
    registerEpgTimestampFunction,
} from './epg-time';

describe('compact XMLTV import timestamps', () => {
    it.each([
        '20260101001000 +0530',
        '20260228235500 -0030',
        '20260229010000 +0000',
        '20280229010000 +0000',
        '20261231240000 +0000',
        '20260101240001 +0000',
        '20260100101010 +0000',
        '20261301101010 +0000',
        '20260101101060 +0000',
        '20260101101010 +2400',
        '20260101101010 +0000 (invalid',
        '202601011010 +0100',
        '20260101101010 UTC',
        '2026-01-01T10:10:10.123Z',
    ])('matches strict parsing for %s', (value) => {
        expect(parseXmltvDate(value, true)).toBe(parseXmltvDate(value));
    });
});

describe('EPG SQLite timestamps', () => {
    let db: Database.Database;

    beforeEach(() => {
        db = new Database(':memory:');
        registerEpgTimestampFunction(db);
    });

    afterEach(() => {
        db.close();
    });

    it('folds non-ASCII channel keys, which SQLite LOWER leaves alone', () => {
        registerEpgChannelKeyFoldFunction(db);
        const fold = db.prepare(
            'SELECT epg_fold_channel_key(?) AS folded, LOWER(?) AS lower'
        );

        expect(fold.get('ÄB', 'ÄB')).toEqual({ folded: 'äb', lower: 'Äb' });
        expect(fold.get(7, 7)).toMatchObject({ folded: null });
    });

    it.each([
        ['2026-11-31 13:30:00+00:00', null],
        ['2026-02-29T13:30:00.000Z', null],
        ['2028-02-29 13:30:00+01:00', '2028-02-29T12:30:00.000Z'],
        ['2026-11-30T24:30:00.000Z', null],
        ['2026-11-30T13:30:00.0019+01:00', '2026-11-30T12:30:00.001Z'],
        ['2026-11-30 13:30:00 EST', '2026-11-30T18:30:00.000Z'],
        ['2026-11-30 13:30:00 GMT+1', '2026-11-30T12:30:00.000Z'],
        ['2026-11-30 13:30:00 GMT+1:3', '2026-11-30T12:27:00.000Z'],
        ['2026-11-30 13:30:00 UTC-1:30', '2026-11-30T15:00:00.000Z'],
        ['20261130133000 GMT+130', '2026-11-30T12:00:00.000Z'],
        ['2026-11-30 13:30:00 GMT+0100 (CET)', '2026-11-30T12:30:00.000Z'],
        [
            '20261130133000 GMT+1 (Central European Time)',
            '2026-11-30T12:30:00.000Z',
        ],
        [
            '2026-11-30 13:30:00 GMT+0100 (CET) (Winter Schedule)',
            '2026-11-30T12:30:00.000Z',
        ],
        [
            '20261130133000 GMT+1 (CET (Winter Schedule)) ()',
            '2026-11-30T12:30:00.000Z',
        ],
        ['2026-02-29 13:30:00 GMT+0100 (CET)', null],
        ['2026-02-29 13:30:00 GMT+0100 (CET) (Winter Schedule)', null],
        ['2026-11-30 13:30:00 GMT+0100 (CET) text (Winter Schedule)', null],
        ['2026-11-30 13:30:00 GMT+0100 (CET))', null],
        ['2026-11-30 13:30:00 (CET) (Winter Schedule)', null],
        ['2026-11-30 13:30:00 GMT+24', null],
    ])('validates and normalizes %s consistently', (value, expected) => {
        const writer = epgSqlTimestamp(
            String.raw,
            'value',
            (input) => `unixepoch(${input}, 'subsec')`,
            'xmltv_legacy_epoch(value)'
        );
        const reader = epgSqlTimestamp(
            String.raw,
            'value',
            (input) => `julianday(${input})`,
            "julianday(xmltv_legacy_epoch(value), 'unixepoch')"
        );
        const result = db
            .prepare(
                `
            WITH input(value) AS (VALUES (?))
            SELECT strftime('%Y-%m-%dT%H:%M:%fZ', (${writer}), 'unixepoch') AS write_time,
                   strftime('%Y-%m-%dT%H:%M:%fZ', (${reader})) AS read_time FROM input
        `
            )
            .get(value);
        expect(result).toEqual({ write_time: expected, read_time: expected });
    });

    it.each(['+01:00', ' +0100'])(
        'handles %s natively at millisecond precision',
        (offset) => {
            const fallback = jest.fn(() => null);
            db.function('legacy_probe', { varargs: true }, fallback);
            const timestamp = epgSqlTimestamp(
                String.raw,
                'value',
                (input) => `julianday(${input})`,
                'legacy_probe(value)'
            );
            const expected = '2026-11-30T12:30:00.125Z';
            expect(
                db
                    .prepare(
                        `
                WITH input(value) AS (VALUES (?))
                SELECT strftime('%Y-%m-%dT%H:%M:%fZ', (${timestamp})) AS utc FROM input
            `
                    )
                    .get(`2026-11-30T13:30:00.125${offset}`)
            ).toEqual({ utc: expected });
            expect(fallback).not.toHaveBeenCalled();
        }
    );
});

it('indexes common legacy formats on a plain SQLite connection', () => {
    const raw = new Database(':memory:');
    try {
        const start = epgStartInstant('start');
        raw.exec('CREATE TABLE epg_programs (start TEXT NOT NULL)');
        prepareSmallEpgStartSearchIndex(raw);
        expect(hasEpgStartSearchIndex(raw)).toBe(true);
        const insert = raw.prepare(
            'INSERT INTO epg_programs (start) VALUES (?)'
        );
        for (const value of [
            '2026-06-21T11:00:00Z',
            '2026-06-21 06:00:00 EST',
            '2026-06-21T12:00:00 +0100',
            '\u00a0202606211230 +0100',
            '2026-06-21T12:00:00.1234567+01:00',
            '2026-06-21 06:00:00.1245678 EST',
            '2026-06-21 11:00 GMT+0200',
            '2026-06-2112:00:00 EST',
            '2026-11-31 13:30:00+00:00',
            '20260621240100 +0000',
            '2026-06-21 24:01:00 EST',
        ])
            insert.run(value);
        expect(
            raw
                .prepare(`SELECT ${start} FROM epg_programs ORDER BY ${start}`)
                .pluck()
                .all()
        ).toEqual([
            ...Array(5).fill(null),
            ...Array(3).fill(Date.parse('2026-06-21T11:00:00Z') / 1000),
            Date.parse('2026-06-21T11:00:00.123Z') / 1000,
            Date.parse('2026-06-21T11:00:00.124Z') / 1000,
            Date.parse('2026-06-21T11:30:00Z') / 1000,
        ]);
        expect(raw.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
        raw.close();
    }
});

it('leaves a large existing SQLite cache unindexed during initialization', () => {
    const raw = new Database(':memory:');
    try {
        raw.exec(`
            CREATE TABLE epg_programs (start TEXT NOT NULL);
            WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM n WHERE i < 10_001)
            INSERT INTO epg_programs SELECT '2026-06-21 06:00:00 EST' FROM n
        `);
        prepareSmallEpgStartSearchIndex(raw);
        expect(hasEpgStartSearchIndex(raw)).toBe(false);

        expect(raw.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
        raw.close();
    }
});

it('keeps an existing SQLite cache readable when another connection is writing', () => {
    const directory = mkdtempSync(join(tmpdir(), 'iptvnator-epg-index-'));
    const path = join(directory, 'archive.sqlite');
    const writer = new Database(path);
    const reader = new Database(path, { timeout: 100 });
    try {
        writer.pragma('journal_mode = WAL');
        writer.exec(`
            CREATE TABLE epg_programs (start TEXT NOT NULL);
            INSERT INTO epg_programs VALUES ('2026-06-21T11:00:00Z');
            BEGIN IMMEDIATE;
        `);
        expect(() => prepareSmallEpgStartSearchIndex(reader)).not.toThrow();
        expect(hasEpgStartSearchIndex(reader)).toBe(false);
        expect(reader.pragma('busy_timeout', { simple: true })).toBe(100);
        expect(
            reader.prepare('SELECT start FROM epg_programs').pluck().get()
        ).toBe('2026-06-21T11:00:00Z');

        writer.exec('ROLLBACK');
        prepareSmallEpgStartSearchIndex(reader);
        expect(hasEpgStartSearchIndex(reader)).toBe(true);
    } finally {
        reader.close();
        writer.close();
        rmSync(directory, { force: true, recursive: true });
    }
});

it('keeps an existing SQLite cache readable when there is no space for an index', () => {
    const db = new Database(':memory:');
    try {
        db.exec(`
            CREATE TABLE epg_programs (start TEXT NOT NULL);
            INSERT INTO epg_programs VALUES ('2026-06-21T11:00:00Z');
        `);
        db.pragma(
            `max_page_count = ${db.pragma('page_count', { simple: true })}`
        );
        expect(() => prepareSmallEpgStartSearchIndex(db)).not.toThrow();
        expect(hasEpgStartSearchIndex(db)).toBe(false);
        expect(
            db.prepare('SELECT count(*) FROM epg_programs').pluck().get()
        ).toBe(1);
    } finally {
        db.close();
    }
});
