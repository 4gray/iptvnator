import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    STALKER_CATALOG_ITEMS_TABLE_SQL,
    STALKER_CATALOG_STATE_TABLE_SQL,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    STALKER_CATALOG_FIRST_SEEN_FIELD,
    STALKER_CATALOG_NEW_CATEGORY_ID,
    type StalkerCatalogListing,
    type StalkerCatalogPageWrite,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { saveStalkerCatalogPage } from './stalker-catalog.operations';
import { searchStalkerCatalog } from './stalker-catalog-search.operations';

const item = (
    id: string,
    title: string,
    categoryId: string | null,
    added: string
) => ({
    providerId: id,
    title,
    categoryId,
    added,
    payload: { id, name: title },
});

const TITLES = [
    item('1', 'solaris', '7', '2026-01-01 00:00:00'),
    item('2', 'Alien', '7', '2026-03-01 00:00:00'),
    item('3', 'Brazil', '8', '2026-02-01 00:00:00'),
    item('4', 'Stalker', '7', '2026-02-02 00:00:00'),
    item('5', 'Uncategorised', null, '2026-02-03 00:00:00'),
];

describe('Stalker category pages from the local copy', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const store = (overrides: Partial<StalkerCatalogPageWrite> = {}) =>
        saveStalkerCatalogPage(db, 'portal', {
            type: 'vod',
            status: 'complete',
            run: 1,
            nextPage: 2,
            total: TITLES.length,
            items: TITLES,
            ...overrides,
        });

    const list = (
        listing: Partial<StalkerCatalogListing>,
        extra: { term?: string; page?: number; pageSize?: number } = {}
    ) =>
        searchStalkerCatalog(db, 'portal', {
            type: 'vod',
            term: '',
            page: 1,
            listing: {
                categoryId: '7',
                sortBy: 'added',
                ...listing,
            } as StalkerCatalogListing,
            ...extra,
        });

    const titles = async (...args: Parameters<typeof list>) =>
        ((await list(...args))?.items as Array<{ name: string }>).map(
            (row) => row.name
        );

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(`
            CREATE TABLE playlists (id TEXT PRIMARY KEY);
            INSERT INTO playlists (id) VALUES ('portal');
        `);
        sqlite.exec(STALKER_CATALOG_ITEMS_TABLE_SQL);
        sqlite.exec(STALKER_CATALOG_STATE_TABLE_SQL);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => sqlite.close());

    it('does not answer before the first full pass', async () => {
        await store({ status: 'running' });
        expect(await list({})).toBeNull();
    });

    it('lists one category, newest first', async () => {
        await store();
        expect(await titles({})).toEqual(['Alien', 'Stalker', 'solaris']);
        expect((await list({}))?.total).toBe(3);
    });

    it('lists every category for "*", rows without a category included', async () => {
        await store();
        expect(await titles({ categoryId: '*' })).toEqual([
            'Alien',
            'Uncategorised',
            'Stalker',
            'Brazil',
            'solaris',
        ]);
    });

    it('orders by title without regard to letter case', async () => {
        await store();
        expect(await titles({ sortBy: 'name' })).toEqual([
            'Alien',
            'solaris',
            'Stalker',
        ]);
    });

    it('pages through a category', async () => {
        await store();
        expect(await titles({}, { pageSize: 2 })).toEqual(['Alien', 'Stalker']);
        expect(await titles({}, { pageSize: 2, page: 2 })).toEqual(['solaris']);
        expect((await list({}, { pageSize: 2, page: 2 }))?.total).toBe(3);
    });

    it('narrows a category by a search term', async () => {
        await store();
        expect(await titles({}, { term: 'al' })).toEqual(['Alien', 'Stalker']);
        expect(await titles({ categoryId: '8' }, { term: 'alien' })).toEqual(
            []
        );
    });

    it('leaves a category it has no rows for to the portal', async () => {
        await store();
        expect(await list({ categoryId: '99' })).toBeNull();
        // Also while searching in it: no match there is not an answer.
        expect(await list({ categoryId: '99' }, { term: 'alien' })).toBeNull();
        // An empty copy is a real answer for the whole catalog.
        await store({ items: [], run: 2 });
        expect((await list({ categoryId: '*', sortBy: 'name' }))?.total).toBe(
            0
        );
    });

    it('leaves the date order of a portal without dates to the portal', async () => {
        await store({
            items: TITLES.map((title) => ({ ...title, added: null })),
        });
        expect(await list({ categoryId: '*' })).toBeNull();
        expect(await titles({ sortBy: 'name' })).toEqual([
            'Alien',
            'solaris',
            'Stalker',
        ]);
    });

    it('lists the new titles, latest first met first, in any sort and without dates', async () => {
        await store({
            items: TITLES.map((title) => ({ ...title, added: null })),
        });
        const seen = (id: string, at: string | null) =>
            sqlite
                .prepare(
                    'UPDATE stalker_catalog_items SET first_seen = ? WHERE provider_id = ?'
                )
                .run(at, id);
        const now = Date.now();
        seen('3', new Date(now - 3_600_000).toISOString());
        seen('1', new Date(now - 60_000).toISOString());
        seen('5', new Date(now - 2 * 86_400_000).toISOString());
        seen('2', '2020-01-01T00:00:00.000Z');

        for (const sortBy of ['added', 'name'] as const) {
            expect(
                await titles({
                    categoryId: STALKER_CATALOG_NEW_CATEGORY_ID,
                    sortBy,
                })
            ).toEqual(['solaris', 'Brazil', 'Uncategorised']);
        }
        const result = await list({
            categoryId: STALKER_CATALOG_NEW_CATEGORY_ID,
            excludeCategoryIds: ['8', ''],
        });
        expect(result?.total).toBe(1);
        expect(result?.items).toEqual([
            expect.objectContaining({
                name: 'solaris',
                [STALKER_CATALOG_FIRST_SEEN_FIELD]: expect.any(String),
            }),
        ]);
        // Nothing new is a real, empty answer, not one for the portal.
        sqlite.exec('UPDATE stalker_catalog_items SET first_seen = NULL');
        expect(
            await list({ categoryId: STALKER_CATALOG_NEW_CATEGORY_ID })
        ).toEqual({ items: [], total: 0 });
    });

    it('rejects a listing it does not understand', async () => {
        await store();
        expect(await list({ categoryId: '' })).toBeNull();
        expect(
            await list({ sortBy: 'rating' as StalkerCatalogListing['sortBy'] })
        ).toBeNull();
    });
});
