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
import { searchStalkerCatalog } from './stalker-catalog-search.operations';

const item = (id: string, title: string, added = '2026-01-01 00:00:00') => ({
    providerId: id,
    title,
    categoryId: '7',
    added,
    payload: { id, name: title },
});

const TITLES = [
    item('1', 'The Matrix', '2026-01-01 00:00:00'),
    item('2', 'Matrix Reloaded', '2026-03-01 00:00:00'),
    item('3', 'Брат 2', '2026-02-01 00:00:00'),
    item('4', '100% Wolf', '2026-02-02 00:00:00'),
    item('5', 'Solaris', '2026-02-03 00:00:00'),
];

describe('Stalker catalog search against SQLite', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const store = (
        overrides: Partial<StalkerCatalogPageWrite> = {},
        playlistId = 'portal'
    ) =>
        saveStalkerCatalogPage(db, playlistId, {
            type: 'vod',
            status: 'complete',
            run: 1,
            nextPage: 2,
            total: TITLES.length,
            items: TITLES,
            ...overrides,
        });

    const search = (
        term: string,
        extra: {
            type?: StalkerCatalogType;
            page?: number;
            pageSize?: number;
        } = {}
    ) =>
        searchStalkerCatalog(db, 'portal', {
            type: 'vod',
            term,
            page: 1,
            ...extra,
        });

    const titles = async (term: string) =>
        ((await search(term))?.items as Array<{ name: string }>).map(
            (row) => row.name
        );

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(`
            CREATE TABLE playlists (id TEXT PRIMARY KEY);
            INSERT INTO playlists (id) VALUES ('portal'), ('other');
        `);
        sqlite.exec(STALKER_CATALOG_ITEMS_TABLE_SQL);
        sqlite.exec(STALKER_CATALOG_STATE_TABLE_SQL);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => sqlite.close());

    it('does not answer without a copy or before its first full pass', async () => {
        expect(await search('matrix')).toBeNull();

        await store({ status: 'running' });
        expect(await search('matrix')).toBeNull();

        await store({ status: 'complete' });
        expect(await search('matrix', { type: 'series' })).toBeNull();
        expect(await search('matrix')).not.toBeNull();
    });

    it('keeps answering while a later refresh is running', async () => {
        await store();
        await store({ status: 'running', run: 2, nextPage: 2, items: [] });

        expect(await titles('solaris')).toEqual(['Solaris']);
    });

    it('finds titles by substring in any letter case, newest first', async () => {
        await store();

        expect(await titles('MATRIX')).toEqual([
            'Matrix Reloaded',
            'The Matrix',
        ]);
        expect(await titles('брат')).toEqual(['Брат 2']);
        expect(await titles('БРАТ')).toEqual(['Брат 2']);
    });

    it('requires every word and treats LIKE wildcards as text', async () => {
        await store();

        expect(await titles('reloaded matrix')).toEqual(['Matrix Reloaded']);
        expect(await titles('matrix solaris')).toEqual([]);
        expect(await titles('100%')).toEqual(['100% Wolf']);
        expect(await titles('_')).toEqual([]);
        expect(await search('   ')).toEqual({ items: [], total: 0 });
    });

    it('requires both parts of a word joined by punctuation', async () => {
        await store({
            items: [
                item('1', 'Star-Walk'),
                item('2', 'Star Harbor'),
                item('3', 'Evening Walk'),
                item('4', 'Walk of a Star'),
            ],
        });

        expect((await titles('Star-Walk')).sort()).toEqual([
            'Star-Walk',
            'Walk of a Star',
        ]);
        expect(await titles('star: harbor!')).toEqual(['Star Harbor']);
    });

    it('finds an accented title from a term typed with a combining accent', async () => {
        await store({
            items: [item('1', 'Caf\u00e9 Fixture'), item('2', 'Cafe Plain')],
        });

        // The shared pattern builder also offers the unaccented spelling.
        expect(await titles('Cafe\u0301')).toContain('Caf\u00e9 Fixture');
    });

    it('finds a title by its original title, like the portal search does', async () => {
        await store({
            items: [
                {
                    ...item('1', 'Fixture harbour'),
                    payload: {
                        id: '1',
                        name: 'Fixture harbour',
                        o_name: 'Puerto de prueba',
                    },
                },
                item('2', 'Fixture quarry'),
            ],
        });

        expect(await titles('puerto prueba')).toEqual(['Fixture harbour']);
        expect(await titles('fixture puerto')).toEqual(['Fixture harbour']);
    });

    it('pages the matches and reports their total', async () => {
        await store();

        const first = await search('a', { pageSize: 2 });
        const second = await search('a', { pageSize: 2, page: 2 });

        expect(first?.total).toBe(3);
        expect(first?.items).toHaveLength(2);
        expect(second?.items).toHaveLength(1);
        expect((await search('a', { pageSize: 2, page: 9 }))?.items).toEqual(
            []
        );
    });

    it('stays inside one source and rejects a malformed request', async () => {
        await store();
        await store({ items: [item('9', 'Matrix Other')] }, 'other');

        expect(await titles('matrix')).toHaveLength(2);
        expect(
            await searchStalkerCatalog(db, '', {
                type: 'vod',
                term: 'a',
                page: 1,
            })
        ).toBeNull();
        expect(
            await searchStalkerCatalog(db, 'portal', {
                type: 'live' as StalkerCatalogType,
                term: 'a',
                page: 1,
            })
        ).toBeNull();
    });
});
