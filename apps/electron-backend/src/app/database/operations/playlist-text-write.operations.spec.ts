import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    APP_PLAYLIST_TEXT_WRITE_REJECTED,
    APP_PLAYLIST_UPSERT_PERFORMANCE_PHASE,
    toAppPlaylistTextWrite,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database.types';
import { upsertAppPlaylistWrite } from './playlist-text-write.operations';
import {
    getAppPlaylist,
    type AppPlaylistUpsertPhaseCapture,
} from './playlist.operations';

describe('playlist save as text', () => {
    const channel = (index: number) => ({
        id: `channel-${index}`,
        url: `https://streams.example.test/${index}`,
        name: `Channel "${index}" \u00e9\u4e2d`,
        group: { title: index % 2 ? 'Synthetic' : 'Another group' },
        tvg: { id: `ch${index}.example`, name: '', url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
    });
    const m3u = (extra: Record<string, unknown> = {}) => ({
        _id: 'list',
        title: 'Synthetic list',
        url: 'https://lists.example.test/a.m3u',
        count: 3,
        importDate: '2026-01-02T03:04:05.000Z',
        lastUsage: '2026-01-02T03:04:05.000Z',
        updateDate: 1_767_322_245_000,
        autoRefresh: true,
        favorites: ['https://streams.example.test/1'],
        recentlyViewed: [],
        hiddenGroupTitles: ['Old group'],
        epgUrls: ['https://guide.example.test/a.xml'],
        userAgent: 'Synthetic agent',
        // Values JSON drops or rewrites, as a page may hold them.
        position: undefined,
        note: null,
        playlist: {
            header: { raw: '#EXTM3U' },
            items: [channel(1), channel(2), channel(3)],
            trailer: { note: 'after the channels' },
        },
        ...extra,
    });
    const xtream = () => ({
        _id: 'portal',
        title: 'Synthetic portal',
        serverUrl: 'https://portal.example.test',
        username: 'synthetic-user',
        password: 'synthetic-pass',
        importDate: '2026-01-02T03:04:05.000Z',
        lastUsage: '2026-01-02T03:04:05.000Z',
    });
    const text = (playlist: Record<string, unknown>) =>
        toAppPlaylistTextWrite(playlist as unknown as Playlist);

    const databases: Database.Database[] = [];
    function open(): { sqlite: Database.Database; db: AppDatabase } {
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        hooks.createTables(sqlite);
        databases.push(sqlite);
        return { sqlite, db: drizzle(sqlite, { schema }) };
    }
    /**
     * Every row a playlist save writes, table by table. `date_created` is
     * the database's own clock at the insert, so it is left out.
     */
    function stored(sqlite: Database.Database) {
        const tables = (
            sqlite
                .prepare(
                    `SELECT name FROM sqlite_schema WHERE type = 'table'
                     AND (name LIKE 'playlist%' OR name LIKE 'm3u_search%')
                     ORDER BY name`
                )
                .pluck()
                .all() as string[]
        ).filter((name) => !/_(data|idx|docsize|config|content)$/.test(name));
        return Object.fromEntries(
            tables.map((name) => [
                name,
                (
                    sqlite
                        .prepare(`SELECT * FROM "${name}" ORDER BY 1, 2`)
                        .all() as Record<string, unknown>[]
                ).map((row) => ({ ...row, date_created: undefined })),
            ])
        );
    }

    function setCreationDate(sqlite: Database.Database, createdAt: string) {
        expect(
            sqlite
                .prepare('UPDATE playlists SET date_created = ?')
                .run(createdAt).changes
        ).toBe(1);
    }

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => {
        jest.restoreAllMocks();
        for (const sqlite of databases.splice(0)) sqlite.close();
    });

    it.each([
        ['an M3U playlist', m3u],
        ['a portal without channels', xtream],
    ])(
        'stores %s the same whether it arrives as text or as an object',
        async (_label, make) => {
            const asObject = open();
            const asText = open();

            // The object as the structured clone hands it to the worker.
            await expect(
                upsertAppPlaylistWrite(asObject.db, structuredClone(make()))
            ).resolves.toEqual({ success: true });
            await expect(
                upsertAppPlaylistWrite(asText.db, structuredClone(text(make())))
            ).resolves.toEqual({ success: true });

            // Simulate independent inserts straddling the SQLite clock's
            // one-second boundary, without relying on the runner wall clock.
            setCreationDate(asObject.sqlite, '2026-01-02 03:04:06');
            setCreationDate(asText.sqlite, '2026-01-02 03:04:07');
            const rows = stored(asText.sqlite);
            expect(rows['playlists']).toHaveLength(1);
            expect(rows['playlist_payloads']).toHaveLength(
                make === m3u ? 1 : 0
            );
            expect(rows).toEqual(stored(asObject.sqlite));
            const restored = await getAppPlaylist(asText.db, make()._id);
            expect(restored).toEqual(
                await getAppPlaylist(asObject.db, make()._id)
            );
            expect(restored?.importDate).toBe(make().importDate);
        }
    );

    it('uses each database creation date for a portal with no supplied import date', async () => {
        const portal = { ...xtream(), importDate: undefined };
        for (const [payload, createdAt] of [
            [portal, '2026-01-02 03:04:06'],
            [text(portal), '2026-01-02 03:04:07'],
        ] as const) {
            const { sqlite, db } = open();
            await expect(upsertAppPlaylistWrite(db, payload)).resolves.toEqual({
                success: true,
            });
            setCreationDate(sqlite, createdAt);
            expect(await getAppPlaylist(db, portal._id)).toMatchObject({
                importDate: createdAt,
                title: portal.title,
            });
        }
    });

    it('replaces a stored playlist like an object save does', async () => {
        const asObject = open();
        const asText = open();
        const renamed = () =>
            m3u({
                title: 'Renamed list',
                favorites: [],
                playlist: { header: { raw: '#EXTM3U' }, items: [channel(4)] },
            });

        for (const { db } of [asObject, asText]) {
            await upsertAppPlaylistWrite(db, m3u());
        }
        await upsertAppPlaylistWrite(asObject.db, renamed());
        await upsertAppPlaylistWrite(asText.db, text(renamed()));

        expect(stored(asText.sqlite)).toEqual(stored(asObject.sqlite));
        expect(await getAppPlaylist(asText.db, 'list')).toMatchObject({
            title: 'Renamed list',
            playlist: { items: [channel(4)] },
        });
    });

    it.each([
        [
            'broken text',
            { _id: 'list', document: '{"_id":"list"', channels: 0 },
        ],
        [
            'the text of another playlist',
            { ...text(m3u({ _id: 'other' })), _id: 'list' },
        ],
        ['a wrong channel count', { ...text(m3u()), channels: 2 }],
    ])(
        'writes nothing for %s and asks for the object',
        async (_label, write) => {
            const { sqlite, db } = open();
            const before = stored(sqlite);

            await expect(upsertAppPlaylistWrite(db, write)).resolves.toEqual(
                APP_PLAYLIST_TEXT_WRITE_REJECTED
            );

            expect(stored(sqlite)).toEqual(before);
        }
    );

    it('still refuses a playlist without an id', async () => {
        const { db } = open();

        await expect(
            upsertAppPlaylistWrite(db, { title: 'No id' })
        ).rejects.toThrow('Playlist ID is required for upsert');
    });

    it('reports the same phases with the channel count of the parsed playlist', async () => {
        const { db } = open();
        const phases: [string, unknown][] = [];
        const capture: AppPlaylistUpsertPhaseCapture = {
            captureSync: (phase, execute, metadata) => {
                const result = execute();
                phases.push([phase, metadata?.(result)]);
                return result;
            },
            captureAsync: async (phase, execute, metadata) => {
                const result = await execute();
                phases.push([phase, metadata?.(result)]);
                return result;
            },
        };

        await upsertAppPlaylistWrite(db, text(m3u()), capture);

        expect(phases).toEqual([
            [
                APP_PLAYLIST_UPSERT_PERFORMANCE_PHASE.SERIALIZE_PLAYLIST,
                { itemCount: 3 },
            ],
            [
                APP_PLAYLIST_UPSERT_PERFORMANCE_PHASE.SQLITE_WRITE,
                { itemCount: 1 },
            ],
        ]);
    });
});
