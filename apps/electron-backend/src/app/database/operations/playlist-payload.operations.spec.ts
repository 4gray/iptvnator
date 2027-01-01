import {
    __databaseConnectionTestHooks as hooks,
    reconcilePlaylistPayloadTable,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database.types';
import { globalSearch } from './content.operations';
import { migrateAppPlaylists } from './playlist-migration.operations';
import { writePlaylistRow } from './playlist-payload.operations';
import {
    deleteAllPlaylists,
    deletePlaylist,
    getAppPlaylist,
    getAppPlaylistFavoriteChannels,
    getAppPlaylists,
    upsertAppPlaylist,
    upsertAppPlaylists,
} from './playlist.operations';

describe('M3U playlist documents outside the playlists row', () => {
    const url = 'https://streams.example.test/aurora';
    const channel = {
        id: 'aurora',
        url,
        name: 'Aurora',
        group: { title: 'Synthetic' },
        tvg: { id: '', name: '', url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
    };
    const m3u = (id = 'list', extra: Record<string, unknown> = {}) => ({
        _id: id,
        title: 'Synthetic list',
        filename: 'synthetic.m3u',
        count: 1,
        favorites: [url],
        recentlyViewed: [],
        playlist: { header: {}, items: [channel] },
        ...extra,
    });
    const xtream = {
        _id: 'portal',
        title: 'Synthetic portal',
        serverUrl: 'https://portal.example.test',
        username: 'synthetic-user',
        password: 'synthetic-password',
        serverTimezone: 'Europe/Berlin',
    };
    let sqlite: Database.Database;
    let db: AppDatabase;
    let statements: string[];
    const stored = (id: string) =>
        sqlite
            .prepare(
                `SELECT playlists.payload AS inline, moved.payload AS moved
                 FROM playlists LEFT JOIN playlist_payloads AS moved
                   ON moved.playlist_id = playlists.id
                 WHERE playlists.id = ?`
            )
            .get(id) as { inline: string | null; moved: string | null };
    const setKillSwitch = (value?: string) => {
        const env = { ...process.env };
        delete env['IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'];
        if (value) env['IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'] = value;
        jest.replaceProperty(process, 'env', env);
    };

    beforeEach(() => {
        setKillSwitch();
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        statements = [];
        sqlite = new Database(':memory:', {
            verbose: (sql) => statements.push(String(sql)),
        });
        sqlite.pragma('foreign_keys = ON');
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    it('stores an M3U document in the table and reads the same playlist back', async () => {
        await upsertAppPlaylist(db, m3u());

        expect(stored('list').inline).toBeNull();
        expect(JSON.parse(stored('list').moved ?? '')).toMatchObject({
            filename: 'synthetic.m3u',
            playlist: { items: [channel] },
        });
        expect(await getAppPlaylist(db, 'list')).toMatchObject(m3u());
        expect(await getAppPlaylists(db)).toEqual([
            expect.objectContaining({ _id: 'list', filename: 'synthetic.m3u' }),
        ]);
        expect(await getAppPlaylistFavoriteChannels(db, 'list')).toEqual([
            expect.objectContaining({ favoriteId: url, channel }),
        ]);
        const found = await globalSearch(db, 'aurora', ['live'], false, [
            'm3u',
        ]);
        expect(found.map((result) => result.title)).toEqual(['Aurora']);
    });

    it('replaces the document on the next upsert and keeps one copy', async () => {
        await upsertAppPlaylists(db, [m3u(), m3u('other')]);
        await upsertAppPlaylist(
            db,
            m3u('list', { playlist: { header: {}, items: [] } })
        );

        expect((await getAppPlaylist(db, 'list'))?.['playlist']).toEqual({
            header: {},
            items: [],
        });
        expect(
            sqlite.prepare('SELECT COUNT(*) AS n FROM playlist_payloads').get()
        ).toEqual({ n: 2 });
    });

    it('rewrites only the small columns on a favorite or history write', async () => {
        await upsertAppPlaylist(db, m3u());
        const document = stored('list').moved;
        statements.length = 0;

        sqlite
            .prepare('UPDATE playlists SET recently_viewed = ? WHERE id = ?')
            .run('["synthetic"]', 'list');

        expect(stored('list')).toEqual({ inline: null, moved: document });
        expect((await getAppPlaylist(db, 'list'))?.['recentlyViewed']).toEqual([
            'synthetic',
        ]);
    });

    it('keeps Xtream documents, and their stored clock, in the row', async () => {
        await upsertAppPlaylist(db, xtream);
        const { serverTimezone, ...clockless } = xtream;
        await upsertAppPlaylist(db, clockless);

        expect(stored('portal').moved).toBeNull();
        expect(JSON.parse(stored('portal').inline ?? '')).toMatchObject({
            serverTimezone,
        });
    });

    it('reads a document an older release left in the row, then moves it once', async () => {
        const legacy = JSON.stringify(m3u());
        sqlite
            .prepare(
                `INSERT INTO playlists (id, name, type, favorites, payload)
                 VALUES ('list', 'Synthetic list', 'm3u-file', ?, ?)`
            )
            .run(JSON.stringify([url]), legacy);
        const before = await getAppPlaylist(db, 'list');
        expect(before).toMatchObject(m3u());

        expect(reconcilePlaylistPayloadTable(sqlite)).toBe('moved');
        expect(stored('list')).toEqual({ inline: null, moved: legacy });
        expect(await getAppPlaylist(db, 'list')).toEqual(before);
        expect(reconcilePlaylistPayloadTable(sqlite)).toBe('unchanged');
    });

    it('lets a document written by an older release replace the moved copy', async () => {
        await upsertAppPlaylist(db, m3u());
        // The older release saw no document and refreshed the playlist.
        const refreshed = JSON.stringify(
            m3u('list', { filename: 'refreshed.m3u' })
        );
        sqlite
            .prepare('UPDATE playlists SET payload = ? WHERE id = ?')
            .run(refreshed, 'list');

        // Readers already see it, also when the move below cannot run.
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            filename: 'refreshed.m3u',
        });
        expect(await getAppPlaylists(db)).toEqual([
            expect.objectContaining({
                filename: 'refreshed.m3u',
            }),
        ]);

        expect(reconcilePlaylistPayloadTable(sqlite)).toBe('moved');
        expect(stored('list')).toEqual({ inline: null, moved: refreshed });
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            filename: 'refreshed.m3u',
        });
    });

    it('removes the document with its playlist', async () => {
        await upsertAppPlaylists(db, [m3u(), m3u('other')]);

        await deletePlaylist(db, 'list');

        expect(
            sqlite.prepare('SELECT playlist_id FROM playlist_payloads').all()
        ).toEqual([{ playlist_id: 'other' }]);
    });

    it('leaves the stored document alone when a row carries none', async () => {
        await upsertAppPlaylist(db, m3u());
        const document = stored('list').moved;

        db.transaction((tx) =>
            writePlaylistRow(
                tx,
                { id: 'list', name: 'Renamed', type: 'm3u-file' },
                { name: 'Renamed' }
            )
        );

        expect(stored('list')).toEqual({ inline: null, moved: document });
        expect(
            sqlite.prepare("SELECT name FROM playlists WHERE id = 'list'").get()
        ).toEqual({ name: 'Renamed' });
    });

    it('removes every document with all playlists', async () => {
        await upsertAppPlaylists(db, [m3u(), m3u('other'), xtream]);

        await deleteAllPlaylists(db);

        expect(
            sqlite.prepare('SELECT COUNT(*) AS n FROM playlist_payloads').get()
        ).toEqual({ n: 0 });
    });

    it('imports legacy playlists into the table and skips ones that have a document', () => {
        const imported = migrateAppPlaylists(db, [m3u()]);
        expect(imported).toEqual({ success: true, count: 1 });
        expect(stored('list').inline).toBeNull();
        expect(stored('list').moved).not.toBeNull();

        const again = migrateAppPlaylists(
            db,
            [m3u('list', { title: 'Stale copy' })],
            'synthetic-second-import'
        );
        expect(again).toEqual({ success: true, count: 0 });
    });

    describe('with IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE=1', () => {
        it('writes the row again and drops the copy it supersedes', async () => {
            await upsertAppPlaylist(db, m3u());
            setKillSwitch('1');

            expect(reconcilePlaylistPayloadTable(sqlite)).toBe('unchanged');
            expect(await getAppPlaylist(db, 'list')).toMatchObject(m3u());

            await upsertAppPlaylist(db, m3u('list', { count: 3 }));
            expect(stored('list').moved).toBeNull();
            expect(JSON.parse(stored('list').inline ?? '')).toMatchObject({
                count: 3,
            });
            expect(await getAppPlaylist(db, 'list')).toMatchObject({
                count: 3,
            });
        });

        it('prefers the row over a stale copy left by a downgrade', async () => {
            await upsertAppPlaylist(db, m3u());
            const refreshed = JSON.stringify(m3u('list', { count: 2 }));
            sqlite
                .prepare('UPDATE playlists SET payload = ? WHERE id = ?')
                .run(refreshed, 'list');
            setKillSwitch('1');

            expect(reconcilePlaylistPayloadTable(sqlite)).toBe('moved');
            expect(stored('list')).toEqual({ inline: refreshed, moved: null });
        });
    });

    it('leaves both stores untouched when the move fails', () => {
        const legacy = JSON.stringify(m3u());
        sqlite
            .prepare(
                `INSERT INTO playlists (id, name, type, payload)
                 VALUES ('list', 'Synthetic list', 'm3u-url', ?)`
            )
            .run(legacy);
        sqlite.exec(
            `CREATE TRIGGER fail_move BEFORE UPDATE OF payload ON playlists
             BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`
        );
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        expect(reconcilePlaylistPayloadTable(sqlite)).toBe('failed');
        expect(stored('list')).toEqual({ inline: legacy, moved: null });
        expect(warn).toHaveBeenCalledWith(
            '[DB]',
            'playlist document reconcile failed:',
            'synthetic failure'
        );
    });
});
