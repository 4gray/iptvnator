import {
    __databaseConnectionTestHooks as hooks,
    reconcilePlaylistPayloadTable,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database.types';
import { globalSearch } from './content.operations';
import {
    getM3uDocumentMeta,
    saveM3uDocumentMeta,
} from './m3u-document-meta.operations';
import { mutateM3uFavorites } from './m3u-favorites.operations';
import {
    deletePlaylist,
    getAppPlaylist,
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getAppPlaylists,
    upsertAppPlaylist,
} from './playlist.operations';

describe('M3U document fields without the channels', () => {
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
    const m3u = (extra: Record<string, unknown> = {}) => ({
        _id: 'list',
        title: 'Synthetic list',
        url: 'https://lists.example.test/a.m3u',
        count: 1,
        autoRefresh: false,
        favorites: [url],
        recentlyViewed: [],
        hiddenGroupTitles: ['Old group'],
        userAgent: 'Synthetic agent',
        playlist: { header: { raw: '#EXTM3U' }, items: [channel] },
        ...extra,
    });
    let sqlite: Database.Database;
    let db: AppDatabase;
    let statements: string[];
    const count = (table: string) =>
        (
            sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
                n: number;
            }
        ).n;
    const storedDocument = () =>
        (
            sqlite.prepare('SELECT payload FROM playlist_payloads').get() as {
                payload: string;
            }
        ).payload;

    beforeEach(() => {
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

    it('reads the document without its channels', async () => {
        await upsertAppPlaylist(db, m3u());

        const fields = getM3uDocumentMeta(db, 'list');

        expect(fields).toMatchObject({
            _id: 'list',
            title: 'Synthetic list',
            favorites: [url],
            hiddenGroupTitles: ['Old group'],
            playlist: { header: { raw: '#EXTM3U' } },
        });
        expect(fields?.['playlist']).not.toHaveProperty('items');
    });

    it('saves changed fields without writing or reading the channels again', async () => {
        await upsertAppPlaylist(db, m3u());
        const before = storedDocument();
        const fields = getM3uDocumentMeta(db, 'list');

        statements.length = 0;
        expect(
            saveM3uDocumentMeta(db, {
                ...fields,
                title: 'Renamed list',
                hiddenGroupTitles: ['Synthetic'],
                userAgent: undefined,
                favorites: [],
                autoRefresh: true,
            })
        ).toEqual({ success: true });
        expect(statements.join('\n')).not.toContain('playlist_payloads');
        expect(storedDocument()).toBe(before);

        statements.length = 0;
        expect(getM3uDocumentMeta(db, 'list')).toMatchObject({
            title: 'Renamed list',
            hiddenGroupTitles: ['Synthetic'],
            favorites: [],
            autoRefresh: true,
        });
        expect(statements.join('\n')).not.toContain('playlist_payloads');

        const whole = await getAppPlaylist(db, 'list');
        expect(whole).toMatchObject({
            title: 'Renamed list',
            hiddenGroupTitles: ['Synthetic'],
            favorites: [],
            autoRefresh: true,
            playlist: { header: { raw: '#EXTM3U' }, items: [channel] },
        });
        expect(whole?.['userAgent']).toBeUndefined();
        expect(await getAppPlaylists(db)).toEqual([whole]);
        expect(await getAppPlaylistMetas(db)).toEqual([
            expect.objectContaining({ _id: 'list', autoRefresh: true }),
        ]);
    });

    it('keeps a new position in the source list and the channels in place', async () => {
        await upsertAppPlaylist(db, m3u({ position: 0 }));
        const before = storedDocument();

        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            position: 2,
        });

        expect(await getAppPlaylistMetas(db)).toEqual([
            expect.objectContaining({ _id: 'list', position: 2 }),
        ]);
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            position: 2,
            playlist: { items: [channel] },
        });
        expect(storedDocument()).toBe(before);
    });

    it('gives the same playlist as a whole-document write of the same change', async () => {
        const change = {
            title: 'Renamed list',
            hiddenGroupTitles: [],
            epgUrls: ['https://epg.example.test/a.xml'],
            referrer: 'https://ref.example.test',
            lastUsage: '2026-02-02T00:00:00.000Z',
        };
        await upsertAppPlaylist(db, m3u());
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            ...change,
        });
        const compact = await getAppPlaylist(db, 'list');

        await upsertAppPlaylist(db, { ...m3u(), ...change });

        expect(compact).toEqual(await getAppPlaylist(db, 'list'));
        // The whole document is current again: no fields row shadows it.
        expect(count('playlist_document_meta')).toBe(0);
    });

    it('keeps favorites written by the compact favorite operation', async () => {
        await upsertAppPlaylist(db, m3u({ favorites: [] }));
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            title: 'Renamed list',
        });

        await mutateM3uFavorites(db, 'list', { kind: 'add', url });

        expect(getM3uDocumentMeta(db, 'list')).toMatchObject({
            title: 'Renamed list',
            favorites: [url],
        });
        expect(await getAppPlaylistFavoriteChannels(db, 'list')).toEqual([
            expect.objectContaining({ favoriteId: url, channel }),
        ]);
    });

    it('hides groups saved this way from global search', async () => {
        await upsertAppPlaylist(db, m3u({ hiddenGroupTitles: [] }));
        const search = () =>
            globalSearch(db, 'aurora', ['live'], true, ['m3u']).then((found) =>
                found.map((result) => result.title)
            );
        expect(await search()).toEqual(['Aurora']);

        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            hiddenGroupTitles: ['Synthetic'],
        });
        expect(await search()).toEqual([]);

        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            hiddenGroupTitles: [],
        });
        expect(await search()).toEqual(['Aurora']);
    });

    it('strips channels a caller passes and never stores them', async () => {
        await upsertAppPlaylist(db, m3u());

        saveM3uDocumentMeta(db, { ...m3u(), title: 'Renamed list' });

        const meta = sqlite
            .prepare('SELECT meta FROM playlist_document_meta')
            .get() as { meta: string };
        expect(meta.meta).not.toContain('Aurora');
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            title: 'Renamed list',
            playlist: { items: [channel] },
        });
    });

    it('does not cover other sources, missing playlists or a document in the row', async () => {
        const portal = {
            _id: 'portal',
            title: 'Synthetic portal',
            serverUrl: 'https://portal.example.test',
            username: 'synthetic-user',
            password: 'synthetic-password',
        };
        await upsertAppPlaylist(db, portal);
        expect(getM3uDocumentMeta(db, 'portal')).toBeNull();
        expect(saveM3uDocumentMeta(db, portal)).toBeNull();
        expect(getM3uDocumentMeta(db, 'missing')).toBeNull();
        expect(saveM3uDocumentMeta(db, m3u({ _id: 'missing' }))).toBeNull();
        expect(saveM3uDocumentMeta(db, { title: 'No id' })).toBeNull();
        expect(count('playlists')).toBe(1);

        // An older release, or the payload-table kill switch, wrote the
        // document into the row.
        await upsertAppPlaylist(db, m3u());
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            title: 'Renamed list',
        });
        sqlite.exec(
            'UPDATE playlists SET payload = (SELECT payload FROM playlist_payloads WHERE playlist_id = id)'
        );
        expect(getM3uDocumentMeta(db, 'list')).toBeNull();
        expect(saveM3uDocumentMeta(db, m3u())).toBeNull();
        // That document is newer than the fields saved before it.
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            title: 'Synthetic list',
            playlist: { items: [channel] },
        });
        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('moved');
        expect(count('playlist_document_meta')).toBe(0);
        expect(getM3uDocumentMeta(db, 'list')).toMatchObject({
            title: 'Synthetic list',
        });
    });

    it('drops the fields when a release that does not know them writes the document', async () => {
        await upsertAppPlaylist(db, m3u());
        saveM3uDocumentMeta(db, {
            ...getM3uDocumentMeta(db, 'list'),
            title: 'Renamed list',
        });

        // What the previous release's whole-document write does.
        sqlite
            .prepare(
                `INSERT INTO playlist_payloads (playlist_id, payload) VALUES ('list', ?)
                 ON CONFLICT (playlist_id) DO UPDATE SET payload = excluded.payload`
            )
            .run(JSON.stringify(m3u({ title: 'Renamed by the old release' })));

        expect(count('playlist_document_meta')).toBe(0);
        expect(await getAppPlaylist(db, 'list')).toMatchObject({
            title: 'Renamed by the old release',
        });
    });

    it('removes the fields with the playlist', async () => {
        await upsertAppPlaylist(db, m3u());
        saveM3uDocumentMeta(db, getM3uDocumentMeta(db, 'list') ?? {});
        expect(count('playlist_document_meta')).toBe(1);

        await deletePlaylist(db, 'list');

        expect(count('playlist_document_meta')).toBe(0);
    });
});
