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
import { getStalkerCatalogItem } from './stalker-catalog-item.operations';
import { saveStalkerCatalogPage } from './stalker-catalog.operations';

describe('One title of the Stalker local copy by id', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    const store = (
        playlistId: string,
        overrides: Partial<StalkerCatalogPageWrite> = {}
    ) =>
        saveStalkerCatalogPage(db, playlistId, {
            type: 'vod',
            status: 'running',
            run: 1,
            nextPage: 2,
            total: 40,
            items: [
                {
                    providerId: '42',
                    title: 'Solaris',
                    categoryId: '7',
                    added: '2026-01-01 00:00:00',
                    payload: { id: '42', name: 'Solaris', category_id: '7' },
                },
            ],
            ...overrides,
        });

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(`
            CREATE TABLE playlists (id TEXT PRIMARY KEY);
            INSERT INTO playlists (id) VALUES ('portal'), ('other');
        `);
        sqlite.exec(STALKER_CATALOG_ITEMS_TABLE_SQL);
        sqlite.exec(STALKER_CATALOG_STATE_TABLE_SQL);
        db = drizzle(sqlite, { schema }) as unknown as AppDatabase;
    });

    afterEach(() => sqlite.close());

    it('returns the row as the portal listed it, also from an unfinished copy', async () => {
        await store('portal');

        await expect(
            getStalkerCatalogItem(db, 'portal', 'vod', '42')
        ).resolves.toEqual({ id: '42', name: 'Solaris', category_id: '7' });
    });

    it('keeps sources and content types apart', async () => {
        await store('portal');
        await store('other', {
            type: 'series',
            items: [
                {
                    providerId: '42',
                    title: 'Stalker',
                    categoryId: '9',
                    added: null,
                    payload: { id: '42', name: 'Stalker' },
                },
            ],
        });

        await expect(
            getStalkerCatalogItem(db, 'portal', 'series', '42')
        ).resolves.toBeNull();
        await expect(
            getStalkerCatalogItem(db, 'other', 'vod', '42')
        ).resolves.toBeNull();
        await expect(
            getStalkerCatalogItem(db, 'other', 'series', '42')
        ).resolves.toEqual({ id: '42', name: 'Stalker' });
    });

    it('answers null for a title the copy does not hold', async () => {
        await store('portal');

        await expect(
            getStalkerCatalogItem(db, 'portal', 'vod', '43')
        ).resolves.toBeNull();
    });

    it('answers null for a malformed request', async () => {
        await store('portal');

        await expect(
            getStalkerCatalogItem(db, '', 'vod', '42')
        ).resolves.toBeNull();
        await expect(
            getStalkerCatalogItem(
                db,
                'portal',
                'itv' as StalkerCatalogType,
                '42'
            )
        ).resolves.toBeNull();
        await expect(
            getStalkerCatalogItem(db, 'portal', 'vod', 42 as unknown as string)
        ).resolves.toBeNull();
    });

    it('answers null for a row whose payload cannot be read', async () => {
        await store('portal');
        sqlite
            .prepare(`UPDATE stalker_catalog_items SET payload = '{broken'`)
            .run();

        await expect(
            getStalkerCatalogItem(db, 'portal', 'vod', '42')
        ).resolves.toBeNull();
    });
});
