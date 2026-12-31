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
import { saveStalkerCatalogPage } from './stalker-catalog.operations';
import { findStalkerTitleSources } from './stalker-title-sources.operations';

const row = (
    id: string,
    name: string,
    extra: Record<string, unknown> = {},
    categoryId: string | null = '7'
) => ({
    providerId: id,
    title: name,
    categoryId,
    added: null,
    payload: { id, name, category_id: categoryId, ...extra },
});

describe('Copies of a movie in Stalker local catalogs', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const store = (
        playlistId: string,
        items: StalkerCatalogPageWrite['items'],
        type: StalkerCatalogType = 'vod',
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

    const ids = async (title: string, year?: number) =>
        (await findStalkerTitleSources(db, { title, year })).map(
            (source) => source.xtreamId
        );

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
                ('two', 'Portal Two', NULL);
        `);
        sqlite.exec(STALKER_CATALOG_ITEMS_TABLE_SQL);
        sqlite.exec(STALKER_CATALOG_STATE_TABLE_SQL);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
    });

    afterEach(() => sqlite.close());

    it('returns every copy with the row its stream needs', async () => {
        await store('one', [
            row('1', 'EN - Dune (2021) 4K', { cmd: '/media/1.mpg' }),
            row('2', 'Dune Part Two'),
        ]);
        await store('two', [row('3', 'Dune')]);

        const sources = await findStalkerTitleSources(db, {
            title: 'DE - Dune (2021)',
            year: 2021,
        });

        expect(sources).toEqual([
            {
                playlistId: 'one',
                playlistName: 'Portal One',
                categoryId: 0,
                xtreamId: 1,
                title: 'EN - Dune (2021) 4K',
                posterUrl: null,
                matchConfidence: 'exact',
                year: 2021,
                stalker: {
                    providerId: '1',
                    categoryId: '7',
                    item: {
                        id: '1',
                        name: 'EN - Dune (2021) 4K',
                        category_id: '7',
                        cmd: '/media/1.mpg',
                    },
                },
            },
            expect.objectContaining({ playlistId: 'two', xtreamId: 3 }),
        ]);
    });

    it('tells films of one name apart by the year the portal states', async () => {
        await store('one', [
            row('1', 'Dune', { year: '1984-12-14' }),
            row('2', 'Dune', { year: '2021' }),
            row('3', 'Dune', { year: 'N/A' }),
            row('4', 'Dune 1984'),
        ]);

        expect(await ids('Dune', 2021)).toEqual([2, 3]);
        expect(await ids('Dune')).toEqual([1, 2, 3, 4]);
    });

    it('keeps a number that is part of the name out of the year check', async () => {
        await store('one', [row('1', 'Blade Runner 2049', { year: '2017' })]);

        expect(await ids('Blade Runner 2049')).toEqual([1]);
        expect(await ids('Blade Runner 2049', 2017)).toEqual([1]);
        expect(await ids('Blade Runner', 1982)).toEqual([]);
    });

    it('finds a copy by its original title', async () => {
        await store('one', [
            row('1', 'Леон', { o_name: 'Leon: The Professional' }),
        ]);

        const [source] = await findStalkerTitleSources(db, {
            title: 'Leon The Professional',
        });
        expect(source).toMatchObject({ xtreamId: 1, title: 'Леон' });
    });

    it('holds a year in one name against the other name too', async () => {
        await store('one', [
            row('1', 'Harbor Lights (1984)', { o_name: 'Harbor Lights' }),
            row('2', 'Harbor Lights 1984', { o_name: 'Harbor Lights' }),
            row('3', 'Harbor Lights', { o_name: 'Harbor Lights (1984)' }),
            row('4', 'Огни гавани (2021)', { o_name: 'Harbor Lights' }),
            row('5', 'Бегущий по лезвию 2049', {
                o_name: 'Blade Runner 2049',
            }),
        ]);

        expect(await ids('Harbor Lights', 2021)).toEqual([4]);
        expect(await ids('Blade Runner 2049', 2017)).toEqual([5]);
    });

    it('reads a title whichever side writes the accents', async () => {
        await store('one', [
            row('1', 'Café Harbor'),
            row('2', 'CAFE HARBOR'),
            row('3', 'Тихий чай'),
        ]);

        expect(await ids('Cafe Harbor')).toEqual([1, 2]);
        expect(await ids('Café Harbor')).toEqual([1, 2]);
        expect(await ids('тихий чай')).toEqual([3]);
    });

    it('leaves out shows, hidden categories, half copies and odd ids', async () => {
        await store('one', [
            row('1', 'Fargo', { is_series: '1' }),
            row('2', 'Fargo', {}, '66'),
            row('movie-3', 'Fargo'),
            row('4', 'Fargo'),
        ]);
        await store('one', [row('5', 'Fargo')], 'series');
        await store('two', [row('6', 'Fargo')], 'vod', 'running');

        expect(await ids('Fargo')).toEqual([4]);
    });

    it('returns nothing for a title without words', async () => {
        await store('one', [row('1', 'Dune')]);

        expect(await ids('')).toEqual([]);
        expect(await ids('...')).toEqual([]);
        expect(await ids(null as unknown as string)).toEqual([]);
    });
});
