import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    rowsOfXtreamContentTextRead,
    XTREAM_DATABASE_PERFORMANCE_PHASE,
    type XtreamContentTextRead,
} from '@iptvnator/shared/interfaces';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database/database.types';
import { CATALOG_OPERATIONS } from './database-worker-catalog-operations';
import type { WorkerOperationContext } from './database-worker-operation-context';
import {
    startWorkerPerformanceCapture,
    type WorkerPerformanceCapture,
} from './worker-performance-capture';

jest.mock('./database.worker-connection', () => ({
    getWorkerSqlite: jest.fn(),
    optimizeWorkerDatabase: jest.fn(),
}));

describe('full Xtream list read as text', () => {
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
        db.insert(schema.playlists)
            .values([
                { id: 'synthetic', name: 'Synthetic Source', type: 'xtream' },
                { id: 'empty', name: 'Empty Source', type: 'xtream' },
            ])
            .run();
        db.insert(schema.categories)
            .values([
                {
                    id: 1,
                    playlistId: 'synthetic',
                    xtreamId: 101,
                    name: 'Synthetic Live',
                    type: 'live',
                },
                {
                    id: 2,
                    playlistId: 'synthetic',
                    xtreamId: 201,
                    name: 'Synthetic Films',
                    type: 'movies',
                },
                {
                    id: 3,
                    playlistId: 'synthetic',
                    xtreamId: 301,
                    name: 'Synthetic Shows',
                    type: 'series',
                },
            ])
            .run();
        // Titles a hand-written serializer would trip over, and every
        // nullable column both filled and empty.
        db.insert(schema.content)
            .values([
                {
                    id: 10,
                    categoryId: 2,
                    xtreamId: 1,
                    title: 'Film "One" \\ caf\u00e9 \u5317\u6975\u5149 \u{1F3AC}',
                    type: 'movie',
                    rating: '7.5',
                    added: '1700000300',
                    catalogAdded: 1_700_000_900_000,
                    posterUrl: 'https://images.example.test/one.png',
                    directSource: 'https://streams.example.test/one.mkv',
                    providerOrder: 2048,
                },
                {
                    id: 11,
                    categoryId: 2,
                    xtreamId: 2,
                    title: 'Film\nTwo\u2028</script>\u0000',
                    type: 'movie',
                    rating: null,
                    added: null,
                },
                {
                    id: 12,
                    categoryId: 2,
                    xtreamId: 9_007_199_254_740_991,
                    title: '',
                    type: 'movie',
                    rating: '10',
                    added: 'soon',
                },
                {
                    id: 20,
                    categoryId: 3,
                    xtreamId: 3,
                    title: 'Show One',
                    type: 'series',
                    added: '1700000100',
                },
                {
                    id: 30,
                    categoryId: 1,
                    xtreamId: 4,
                    title: 'Channel One',
                    type: 'live',
                    epgChannelId: 'channel.one.example',
                    tvArchive: 1,
                    tvArchiveDuration: 7,
                },
                {
                    id: 31,
                    categoryId: 1,
                    xtreamId: 5,
                    title: 'Channel Two',
                    type: 'live',
                    tvArchive: 0,
                },
            ])
            .run();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    function read(
        payload: Record<string, unknown>,
        performanceCapture: WorkerPerformanceCapture | null = null
    ): Promise<unknown> {
        return CATALOG_OPERATIONS['DB_GET_CONTENT']({
            db,
            message: { payload },
            performanceCapture,
        } as unknown as WorkerOperationContext) as Promise<unknown>;
    }

    it('checks exact linked IDs in the worker before listing and searching', async () => {
        const playlistId = 'synthetic';
        const categorySelection = {
            version: 1,
            address: {
                instanceId: 'server',
                sourceId: playlistId,
                sourceIncarnation: 'first',
                provider: 'xtream',
                section: 'movie',
                scope: 'shared',
            },
            baseline: {
                revision: 1,
                defaultEnabled: false,
                choices: [{ categoryId: '0201', enabled: true }],
            },
            overrides: null,
            etag: '"selected"',
        };
        const scoped = (
            operation:
                | 'DB_GET_CATEGORIES'
                | 'DB_SEARCH_CONTENT'
                | 'DB_GET_GLOBAL_RECENTLY_ADDED',
            payload: Record<string, unknown>
        ) =>
            CATALOG_OPERATIONS[operation]({
                db,
                message: { payload: { playlistId, ...payload } },
                performanceCapture: null,
            } as unknown as WorkerOperationContext);
        const categories = () =>
            scoped('DB_GET_CATEGORIES', { type: 'movies', categorySelection });
        const list = () =>
            read({ playlistId, type: 'movie', categorySelection });
        const search = () =>
            scoped('DB_SEARCH_CONTENT', {
                searchTerm: 'Film',
                types: ['movie'],
                excludeHidden: true,
                categoryPolicy: { categorySelections: [categorySelection] },
            });
        const recentlyAdded = (kind: string, playlistType?: string) =>
            scoped('DB_GET_GLOBAL_RECENTLY_ADDED', {
                kind,
                limit: 1,
                playlistType,
                categoryPolicy: { categorySelections: [categorySelection] },
            });
        await expect(recentlyAdded('vod', 'xtream')).resolves.toEqual([]);
        // A pre-upgrade numeric row is not evidence that the raw ID matched.
        await expect(categories()).resolves.toEqual([]);
        await expect(list()).resolves.toEqual([]);
        await expect(search()).resolves.toEqual([]);
        sqlite.exec(`
            UPDATE categories SET raw_category_id='0201' WHERE id=2;
            UPDATE content SET raw_category_id='201' WHERE category_id=2;
            UPDATE content SET raw_category_id='0201' WHERE id=10;
        `);
        await expect(categories()).resolves.toHaveLength(1);
        await expect(list()).resolves.toEqual([
            expect.objectContaining({ id: 10 }),
        ]);
        await expect(search()).resolves.toEqual([
            expect.objectContaining({ id: 10 }),
        ]);
        // A newer excluded movie and an unselected series must not consume
        // either per-type window before the dashboard combines the results.
        sqlite.exec(`
            UPDATE categories SET hidden=1 WHERE id=2;
            UPDATE content SET added='1700000600' WHERE id=20;
            INSERT INTO categories (id, playlist_id, type, name, xtream_id, raw_category_id)
            VALUES (4, 'synthetic', 'movies', 'Synthetic excluded', 202, '202');
            INSERT INTO content (id, category_id, type, title, xtream_id, raw_category_id, added)
            VALUES (40, 4, 'movie', 'Synthetic excluded', 40, '202', '1700000500');
        `);
        for (const kind of ['all', 'vod']) {
            await expect(recentlyAdded(kind, 'xtream')).resolves.toEqual([
                expect.objectContaining({ id: 10 }),
            ]);
        }
        await expect(recentlyAdded('series', 'xtream')).resolves.toEqual([]);
        sqlite.exec(`
            UPDATE playlists SET type='stalker' WHERE id='empty';
            UPDATE categories SET playlist_id='empty' WHERE id=3;
        `);
        await expect(recentlyAdded('all')).resolves.toEqual([
            expect.objectContaining({ id: 20 }),
        ]);
    });

    it.each([
        ['movie', 3],
        ['series', 1],
        ['live', 2],
    ])('hands over the same %s rows', async (type, count) => {
        const rows = (await read({ playlistId: 'synthetic', type })) as Array<
            Record<string, unknown>
        >;
        const answer = (await read({
            playlistId: 'synthetic',
            type,
            text: true,
        })) as XtreamContentTextRead;

        expect(rows).toHaveLength(count);
        expect(Object.keys(answer).sort()).toEqual(['count', 'rowsText']);
        expect(answer.count).toBe(count);
        const parsed = rowsOfXtreamContentTextRead(answer);
        expect(parsed).toEqual(rows);
        // Same fields in the same order, `null` where a column is empty.
        expect(parsed?.map((row) => Object.entries(row as object))).toEqual(
            rows.map((row) => Object.entries(row))
        );
    });

    it('hands over a list without rows as an empty list', async () => {
        await expect(
            read({ playlistId: 'empty', type: 'movie', text: true })
        ).resolves.toEqual({ rowsText: '[]', count: 0 });
    });

    it.each([undefined, false, 'true', 1])(
        'answers with the rows unless text is asked for (%s)',
        async (text) => {
            const rows = await read({
                playlistId: 'synthetic',
                type: 'movie',
                text,
            });

            expect(Array.isArray(rows)).toBe(true);
            expect(rows).toHaveLength(3);
        }
    );

    it('reports the same read phase for both forms', async () => {
        const phasesOf = async (payload: Record<string, unknown>) => {
            const capture = startWorkerPerformanceCapture({
                enabled: true,
                requestId: 'request-1',
            });
            await read(payload, capture);
            return capture?.phaseEvents.map(
                ({ boundary, phase, metadata }) => ({
                    boundary,
                    phase,
                    metadata,
                })
            );
        };

        const asRows = await phasesOf({
            playlistId: 'synthetic',
            type: 'movie',
        });
        const asText = await phasesOf({
            playlistId: 'synthetic',
            type: 'movie',
            text: true,
        });

        expect(asRows).toEqual([
            expect.objectContaining({
                phase: XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
            }),
            expect.objectContaining({
                phase: XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
                metadata: expect.objectContaining({ itemCount: 3 }),
            }),
        ]);
        expect(asText).toEqual(asRows);
    });
});
