import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    STALKER_CATALOG_ITEMS_TABLE_SQL,
    STALKER_CATALOG_STATE_TABLE_SQL,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type {
    StalkerCatalogPageWrite,
    StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { matchStalkerTitles } from './stalker-title-match.operations';
import { saveStalkerCatalogPage } from './stalker-catalog.operations';

const row = (
    id: string,
    name: string,
    categoryId: string | null,
    extra: Record<string, unknown> = {}
) => ({
    providerId: id,
    title: name,
    categoryId,
    added: null,
    payload: { id, name, category_id: categoryId, ...extra },
});

describe('Title matching against Stalker local copies', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const store = (
        playlistId: string,
        type: StalkerCatalogType,
        items: StalkerCatalogPageWrite['items'],
        status: StalkerCatalogPageWrite['status'] = 'complete'
    ) =>
        saveStalkerCatalogPage(db, playlistId, {
            type,
            status,
            run: 1,
            nextPage: 2,
            total: items.length,
            items,
        });

    const found = async (...titles: string[]) =>
        (await matchStalkerTitles(db, titles)).map((match) => ({
            query: match.queryTitle,
            id: match.stalker?.providerId,
            playlist: match.playlistId,
            type: match.type,
            year: match.trailingYear,
        }));

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(`
            CREATE TABLE playlists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                payload TEXT
            );
            INSERT INTO playlists (id, name, payload) VALUES
                ('one', 'Portal One', '{"hiddenStalkerCategories":{"vod":["66"]}}'),
                ('two', 'Portal Two', NULL),
                ('odd', 'Portal Odd', 'not json');
        `);
        sqlite.exec(STALKER_CATALOG_ITEMS_TABLE_SQL);
        sqlite.exec(STALKER_CATALOG_STATE_TABLE_SQL);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
    });

    afterEach(() => sqlite.close());

    it('matches the normalized title and hands the row over', async () => {
        await store('one', 'vod', [
            row('1', 'The  MATRIX', '7'),
            row('2', 'Matrix Reloaded', '7'),
        ]);

        const matches = await matchStalkerTitles(db, ['The Matrix']);

        expect(matches).toEqual([
            {
                queryTitle: 'The Matrix',
                playlistId: 'one',
                playlistName: 'Portal One',
                categoryId: 0,
                xtreamId: 0,
                type: 'movie',
                trailingYear: null,
                stalker: {
                    section: 'vod',
                    providerId: '1',
                    categoryId: '7',
                    item: { id: '1', name: 'The  MATRIX', category_id: '7' },
                },
            },
        ]);
    });

    it('returns the stripped year of a year-tagged title', async () => {
        await store('one', 'vod', [
            row('1', 'Dune 2021', '7'),
            row('2', 'Blade Runner 2049', '7'),
        ]);

        expect(await found('Dune', 'Blade Runner 2049')).toEqual([
            {
                query: 'Dune',
                id: '1',
                playlist: 'one',
                type: 'movie',
                year: 2021,
            },
            {
                query: 'Blade Runner 2049',
                id: '2',
                playlist: 'one',
                type: 'movie',
                year: null,
            },
        ]);
    });

    it('matches the original title too', async () => {
        await store('one', 'vod', [
            row('1', 'Леон', '7', { o_name: 'Leon: The Professional' }),
        ]);

        expect(await found('Leon The Professional')).toEqual([
            expect.objectContaining({ id: '1' }),
        ]);
    });

    it('tells series from movies by section and by the series flag', async () => {
        await store('one', 'vod', [
            row('1', 'Fargo', '7', { is_series: '1' }),
            row('2', 'Fargo', '7'),
        ]);
        await store('one', 'series', [row('3', 'Fargo', '8')]);

        expect(
            (await found('Fargo')).map(({ id, type }) => [id, type])
        ).toEqual([
            ['3', 'series'],
            ['1', 'series'],
            ['2', 'movie'],
        ]);
    });

    it('recognizes a show among the movies by any of its shapes', async () => {
        await store('one', 'vod', [
            row('1', 'Fargo', '7', { series: [1, 2, 3] }),
            row('2', 'Fargo', '7', { series: '1' }),
            row('3', 'Fargo', '7', { series: [] }),
        ]);

        expect(
            (await found('Fargo')).map(({ id, type }) => [id, type])
        ).toEqual([
            ['1', 'series'],
            ['2', 'series'],
            ['3', 'movie'],
        ]);
    });

    it('finds a title whatever else the same request brings', async () => {
        await store(
            'odd',
            'vod',
            Array.from({ length: 1500 }, (_, index) =>
                row(String(index), `Sun rising part ${index}`, '7')
            )
        );
        await store('one', 'vod', [row('1', 'Moon', '7')]);

        expect(await found('Sun', 'Moon')).toEqual([
            expect.objectContaining({ query: 'Moon', id: '1' }),
        ]);
    });

    it('answers from every finished copy and from no unfinished one', async () => {
        await store('one', 'vod', [row('1', 'Heat', '7')]);
        await store('two', 'vod', [row('1', 'Heat', '7')], 'running');
        await store('odd', 'vod', [row('5', 'Heat', '7')]);

        expect((await found('Heat')).map((match) => match.playlist)).toEqual([
            'odd',
            'one',
        ]);
    });

    it('leaves out titles of hidden categories', async () => {
        await store('one', 'vod', [
            row('1', 'Heat', '66'),
            row('2', 'Heat', '7'),
            row('3', 'Heat', null),
        ]);

        expect((await found('Heat')).map((match) => match.id)).toEqual([
            '2',
            '3',
        ]);
    });

    it('answers nothing for blank or unusable titles', async () => {
        await store('one', 'vod', [row('1', 'Heat', '7')]);

        expect(await found()).toEqual([]);
        expect(await found('', '   ', '!!!', 7 as unknown as string)).toEqual(
            []
        );
    });

    it('answers nothing when a stored payload cannot be read', async () => {
        await store('one', 'vod', [row('1', 'Heat', '7')]);
        sqlite.prepare(`UPDATE stalker_catalog_items SET payload = '['`).run();

        expect(await found('Heat')).toEqual([]);
    });
});
