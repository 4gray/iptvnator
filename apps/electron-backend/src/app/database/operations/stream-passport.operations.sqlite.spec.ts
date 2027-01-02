import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { STREAM_PASSPORTS_TABLE_SQL } from '@iptvnator/shared/database';
import type {
    StreamPassportFacts,
    StreamPassportKey,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    getStreamPassports,
    saveStreamPassport,
} from './stream-passport.operations';

describe('Stream passports', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const key: StreamPassportKey = {
        playlistId: 'harbor',
        contentType: 'live',
        itemId: '7',
    };
    const facts: StreamPassportFacts = {
        width: 1920,
        height: 1080,
        fps: 50,
        videoCodec: 'h264',
        audioCodec: 'aac',
        audioLanguages: ['eng', 'deu'],
        bitrateBps: 6_000_000,
    };
    const read = async () => (await getStreamPassports(db, [key]))[0];

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec('CREATE TABLE playlists (id TEXT PRIMARY KEY)');
        sqlite.exec(STREAM_PASSPORTS_TABLE_SQL);
        sqlite.exec(STREAM_PASSPORTS_TABLE_SQL);
        sqlite.exec(`INSERT INTO playlists (id) VALUES ('harbor'), ('north')`);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
    });

    afterEach(() => sqlite.close());

    it('keeps the facts and the starts of one stream apart', async () => {
        expect(await read()).toBeUndefined();

        await saveStreamPassport(db, {
            ...key,
            start: { at: 1000, ok: true, startMs: 1800 },
        });
        expect(await read()).toEqual({
            ...key,
            facts: null,
            starts: [{ at: 1000, ok: true, startMs: 1800 }],
        });

        await saveStreamPassport(db, { ...key, facts });
        await saveStreamPassport(db, {
            ...key,
            start: { at: 2000, ok: false, startMs: 900 },
        });
        expect(await read()).toEqual({
            ...key,
            facts,
            starts: [
                { at: 1000, ok: true, startMs: 1800 },
                { at: 2000, ok: false, startMs: null },
            ],
        });
    });

    it('marks a start that broke off and keeps only the latest starts', async () => {
        for (let at = 1; at <= 12; at++) {
            await saveStreamPassport(db, {
                ...key,
                start: { at, ok: true, startMs: 100 },
            });
        }
        await saveStreamPassport(db, { ...key, dropped: true });

        const starts = (await read()).starts;
        expect(starts.map((start) => start.at)).toEqual([
            3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
        ]);
        expect(starts.at(-1)?.dropped).toBe(true);
        expect(starts.at(-2)?.dropped).toBeUndefined();
    });

    it('reads several streams and skips what it does not know', async () => {
        const other = { ...key, playlistId: 'north', itemId: '30' };
        await saveStreamPassport(db, { ...key, facts });
        await saveStreamPassport(db, { ...other, facts });

        const found = await getStreamPassports(db, [
            other,
            { ...key, itemId: '8' },
            { ...key, contentType: 'radio' as never },
            key,
        ]);
        expect(found.map((passport) => passport.playlistId)).toEqual([
            'north',
            'harbor',
        ]);
    });

    it('refuses junk and a source that is gone, and forgets with the source', async () => {
        expect(await saveStreamPassport(db, { ...key, itemId: '' })).toEqual({
            success: false,
        });
        expect(
            await saveStreamPassport(db, { ...key, playlistId: 'gone', facts })
        ).toEqual({ success: false });

        await saveStreamPassport(db, {
            ...key,
            facts: {
                ...facts,
                fps: Number.NaN,
                audioLanguages: 'eng' as never,
            },
        });
        expect((await read()).facts).toMatchObject({
            fps: null,
            audioLanguages: [],
        });

        sqlite.exec(`DELETE FROM playlists WHERE id = 'harbor'`);
        expect(await read()).toBeUndefined();
    });

    it('survives a damaged starts list', async () => {
        await saveStreamPassport(db, { ...key, facts });
        sqlite.exec(`UPDATE stream_passports SET starts = 'oops'`);
        expect((await read()).starts).toEqual([]);
    });
});
