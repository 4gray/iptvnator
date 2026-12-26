import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    STALKER_CATALOG_ITEMS_TABLE_SQL,
    STALKER_CATALOG_STATE_TABLE_SQL,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { StalkerCatalogPageWrite } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    clearStalkerCatalog,
    getStalkerCatalogState,
    saveStalkerCatalogPage,
} from './stalker-catalog.operations';

const item = (id: string, title = `Title ${id}`) => ({
    providerId: id,
    title,
    categoryId: '7',
    added: '2026-01-01 00:00:00',
    payload: { id, name: title },
});

const page = (
    overrides: Partial<StalkerCatalogPageWrite> = {}
): StalkerCatalogPageWrite => ({
    type: 'vod',
    status: 'running',
    run: 1,
    nextPage: 2,
    total: 4,
    items: [item('1'), item('2')],
    ...overrides,
});

describe('Stalker catalog copy against SQLite', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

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

    it('reports no state for a source without a local copy', async () => {
        expect(await getStalkerCatalogState(db, 'portal')).toEqual([]);
        expect(await getStalkerCatalogState(db, '')).toEqual([]);
    });

    it('stores a page with the position reached after it', async () => {
        await saveStalkerCatalogPage(db, 'portal', page());

        expect(await getStalkerCatalogState(db, 'portal')).toEqual([
            {
                type: 'vod',
                status: 'running',
                run: 1,
                nextPage: 2,
                total: 4,
                loaded: 2,
                stored: 2,
                completedAt: null,
                checkedAt: expect.any(String),
            },
        ]);
        expect(await getStalkerCatalogState(db, 'other')).toEqual([]);
    });

    it('updates a title the portal serves again instead of duplicating it', async () => {
        await saveStalkerCatalogPage(db, 'portal', page());
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ nextPage: 3, items: [item('2', 'Renamed'), item('3')] })
        );

        const rows = sqlite
            .prepare(
                'SELECT provider_id, title, payload FROM stalker_catalog_items ORDER BY provider_id'
            )
            .all() as { provider_id: string; title: string; payload: string }[];
        expect(rows.map((row) => row.provider_id)).toEqual(['1', '2', '3']);
        expect(rows[1].title).toBe('Renamed');
        expect(JSON.parse(rows[1].payload)).toEqual({
            id: '2',
            name: 'Renamed',
        });
    });

    it('drops titles a finished pass did not see', async () => {
        await saveStalkerCatalogPage(db, 'portal', page());
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ run: 2, nextPage: 2, items: [item('2')] })
        );
        // The pass is still running: nothing may be removed yet.
        expect((await getStalkerCatalogState(db, 'portal'))[0]).toMatchObject({
            loaded: 1,
            stored: 2,
        });

        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ run: 2, status: 'complete', nextPage: 1, items: [] })
        );

        const [state] = await getStalkerCatalogState(db, 'portal');
        expect(state).toMatchObject({
            status: 'complete',
            run: 2,
            loaded: 1,
            stored: 1,
        });
        expect(state.completedAt).not.toBeNull();
    });

    it('counts titles per category once a full pass has ended', async () => {
        const inCategory = (id: string, categoryId: string | null) => ({
            ...item(id),
            categoryId,
        });
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ items: [inCategory('1', '7'), inCategory('2', '7')] })
        );
        // An unfinished copy has no counts: they would be too low.
        expect(
            (await getStalkerCatalogState(db, 'portal'))[0].categoryCounts
        ).toBeUndefined();

        await saveStalkerCatalogPage(
            db,
            'portal',
            page({
                status: 'complete',
                nextPage: 1,
                items: [inCategory('3', '9'), inCategory('4', null)],
            })
        );

        expect(
            (await getStalkerCatalogState(db, 'portal'))[0].categoryCounts
        ).toEqual({ '7': 2, '9': 1, '': 1 });
    });

    it('marks only the titles a refresh of a finished copy inserts as new', async () => {
        const firstSeen = () =>
            sqlite
                .prepare(
                    'SELECT provider_id AS id, first_seen FROM stalker_catalog_items ORDER BY provider_id'
                )
                .all() as Array<{ id: string; first_seen: string | null }>;
        // The first full pass marks nothing, its last page included.
        await saveStalkerCatalogPage(db, 'portal', page());
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ status: 'complete', items: [item('3')] })
        );
        expect(firstSeen().every((row) => row.first_seen === null)).toBe(true);
        expect(
            (await getStalkerCatalogState(db, 'portal'))[0].newCounts
        ).toEqual({});

        // A refresh inserts one title and updates a known one.
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({
                run: 2,
                status: 'complete',
                keepUnseen: true,
                items: [item('9', 'Fresh'), item('1', 'Renamed')],
            })
        );
        const rows = firstSeen();
        expect(rows.find((row) => row.id === '9')?.first_seen).toEqual(
            expect.any(String)
        );
        expect(
            rows.filter((row) => row.first_seen !== null).map((row) => row.id)
        ).toEqual(['9']);
        expect(
            (await getStalkerCatalogState(db, 'portal'))[0].newCounts
        ).toEqual({ '7': 1 });

        // A later write of the same title keeps when it was first met.
        const before = rows.find((row) => row.id === '9')?.first_seen;
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ run: 3, items: [item('9', 'Fresh again')] })
        );
        expect(firstSeen().find((row) => row.id === '9')?.first_seen).toBe(
            before
        );

        // Titles first met more than a week ago no longer count.
        sqlite.exec(
            `UPDATE stalker_catalog_items SET first_seen = '2020-01-01T00:00:00.000Z'`
        );
        expect(
            (await getStalkerCatalogState(db, 'portal'))[0].newCounts
        ).toEqual({});
    });

    it('tells how many titles of a page an earlier pass had stored', async () => {
        expect(await saveStalkerCatalogPage(db, 'portal', page())).toEqual({
            success: true,
            known: 0,
        });
        // The same pass serving a row again has not met an earlier copy
        expect((await saveStalkerCatalogPage(db, 'portal', page())).known).toBe(
            0
        );

        const refresh = await saveStalkerCatalogPage(
            db,
            'portal',
            page({ run: 2, items: [item('9'), item('2'), item('1')] })
        );
        expect(refresh.known).toBe(2);
        // Another source's or section's rows are not this copy's
        expect(
            (
                await saveStalkerCatalogPage(
                    db,
                    'portal',
                    page({ type: 'series', run: 2 })
                )
            ).known
        ).toBe(0);
    });

    it('keeps the titles a pass that ended early did not meet', async () => {
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ status: 'complete', nextPage: 1 })
        );
        sqlite.exec(
            `UPDATE stalker_catalog_state SET completed_at = '2026-01-01T00:00:00.000Z'`
        );
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ run: 2, items: [item('3')] })
        );

        await saveStalkerCatalogPage(
            db,
            'portal',
            page({
                run: 2,
                status: 'complete',
                nextPage: 1,
                items: [],
                keepUnseen: true,
            })
        );

        // Kept, and part of the pass: the next full pass can still drop them
        expect((await getStalkerCatalogState(db, 'portal'))[0]).toMatchObject({
            status: 'complete',
            run: 2,
            loaded: 3,
            stored: 3,
            // Still the time of the last full pass; the refresh has its own
            completedAt: '2026-01-01T00:00:00.000Z',
        });
        const [state] = await getStalkerCatalogState(db, 'portal');
        expect(Date.parse(state.checkedAt ?? '')).toBeGreaterThan(
            Date.parse('2026-06-01T00:00:00.000Z')
        );
    });

    it('keeps the last known total and completion time on a bare status write', async () => {
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ status: 'complete', items: [item('1')] })
        );
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ status: 'queued', total: null, items: [] })
        );

        const [state] = await getStalkerCatalogState(db, 'portal');
        expect(state.status).toBe('queued');
        expect(state.total).toBe(4);
        expect(state.completedAt).not.toBeNull();
    });

    it('keeps movies and series apart and orders them', async () => {
        await saveStalkerCatalogPage(
            db,
            'portal',
            page({ type: 'series', items: [item('1')] })
        );
        await saveStalkerCatalogPage(db, 'portal', page());

        const states = await getStalkerCatalogState(db, 'portal');
        expect(states.map((state) => [state.type, state.loaded])).toEqual([
            ['vod', 2],
            ['series', 1],
        ]);
    });

    it('rejects a malformed write and skips rows without an id', async () => {
        expect(
            await saveStalkerCatalogPage(
                db,
                'portal',
                page({ type: 'itv' as never })
            )
        ).toEqual({ success: false });
        expect(
            await saveStalkerCatalogPage(
                db,
                'portal',
                page({ status: 'nope' as never })
            )
        ).toEqual({ success: false });
        expect(await saveStalkerCatalogPage(db, '', page())).toEqual({
            success: false,
        });

        await saveStalkerCatalogPage(
            db,
            'portal',
            page({
                run: 0,
                nextPage: -3,
                total: -1,
                items: [item(''), item('9')],
            })
        );
        expect(await getStalkerCatalogState(db, 'portal')).toEqual([
            expect.objectContaining({
                run: 1,
                nextPage: 1,
                total: null,
                loaded: 1,
            }),
        ]);
    });

    it('clears one source and follows a deleted playlist', async () => {
        await saveStalkerCatalogPage(db, 'portal', page());
        await saveStalkerCatalogPage(db, 'other', page());

        expect(await clearStalkerCatalog(db, '')).toEqual({ success: false });
        await clearStalkerCatalog(db, 'portal');
        expect(await getStalkerCatalogState(db, 'portal')).toEqual([]);
        expect((await getStalkerCatalogState(db, 'other'))[0].loaded).toBe(2);

        sqlite.exec(`DELETE FROM playlists WHERE id = 'other'`);
        expect(
            sqlite
                .prepare('SELECT COUNT(*) AS n FROM stalker_catalog_items')
                .get()
        ).toEqual({ n: 0 });
        expect(await getStalkerCatalogState(db, 'other')).toEqual([]);
    });
});
