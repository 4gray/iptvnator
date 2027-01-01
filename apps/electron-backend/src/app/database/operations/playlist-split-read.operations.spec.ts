import { __databaseConnectionTestHooks as hooks } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import {
    APP_PLAYLIST_GET_PERFORMANCE_PHASE,
    joinAppPlaylistSplitRead,
    type PerformancePhaseMetadata,
} from '@iptvnator/shared/interfaces';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../database.types';
import {
    getM3uDocumentMeta,
    saveM3uDocumentMeta,
} from './m3u-document-meta.operations';
import { getAppPlaylistSplit } from './playlist-split-read.operations';
import {
    getAppPlaylist,
    upsertAppPlaylist,
    type AppPlaylistGetPhaseCapture,
} from './playlist.operations';

describe('playlist read in two parts', () => {
    const channel = (index: number) => ({
        id: `channel-${index}`,
        url: `https://streams.example.test/${index}`,
        name: `Channel "${index}" \u00e9\u4e2d`,
        group: { title: 'Synthetic' },
        tvg: { id: '', name: '', url: '', logo: '', rec: '' },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: 'false',
    });
    const m3u = (extra: Record<string, unknown> = {}) => ({
        _id: 'list',
        title: 'Synthetic list',
        url: 'https://lists.example.test/a.m3u',
        count: 3,
        autoRefresh: false,
        favorites: ['https://streams.example.test/1'],
        recentlyViewed: [],
        hiddenGroupTitles: ['Old group'],
        userAgent: 'Synthetic agent',
        // `items` is not the last key on purpose: the join keeps its place.
        playlist: {
            header: { raw: '#EXTM3U' },
            items: [channel(1), channel(2), channel(3)],
            trailer: { note: 'after the channels' },
        },
        ...extra,
    });
    let sqlite: Database.Database;
    let db: AppDatabase;

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        hooks.createTables(sqlite);
        db = drizzle(sqlite, { schema });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    /** Both reads of one playlist; the two-part one joined as the page does. */
    async function bothReads(playlistId = 'list') {
        const whole = await getAppPlaylist(db, playlistId);
        const parts = await getAppPlaylistSplit(db, playlistId);
        return {
            whole,
            parts,
            joined: parts
                ? joinAppPlaylistSplitRead(structuredClone(parts))
                : null,
        };
    }

    it('answers with the playlist without its channels and the document as text', async () => {
        await upsertAppPlaylist(db, m3u());

        const { whole, parts, joined } = await bothReads();

        expect(
            (parts?.playlist.playlist as unknown as { items: unknown[] }).items
        ).toEqual([]);
        expect(typeof parts?.document).toBe('string');
        expect(parts?.channels).toBe(3);
        expect(joined).toEqual(whole);
        // Key for key in the same order.
        expect(JSON.stringify(joined)).toBe(JSON.stringify(whole));
        expect(
            (joined?.playlist as unknown as { items: unknown[] }).items
        ).toHaveLength(3);
    });

    it('keeps fields saved without the channels ahead of the document', async () => {
        await upsertAppPlaylist(db, m3u());
        const fields = getM3uDocumentMeta(db, 'list');
        saveM3uDocumentMeta(db, {
            ...fields,
            title: 'Renamed list',
            hiddenGroupTitles: ['Old group', 'Another group'],
            favorites: [],
        });

        const { whole, joined } = await bothReads();

        expect(whole).toMatchObject({
            title: 'Renamed list',
            hiddenGroupTitles: ['Old group', 'Another group'],
            favorites: [],
        });
        expect(joined).toEqual(whole);
        expect(JSON.stringify(joined)).toBe(JSON.stringify(whole));
    });

    it('reads a document that is still in the playlists row', async () => {
        const key = 'IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE';
        const previous = process.env[key];
        process.env[key] = '1';
        try {
            await upsertAppPlaylist(db, m3u());
        } finally {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        }
        expect(
            sqlite.prepare('SELECT COUNT(*) AS n FROM playlist_payloads').get()
        ).toEqual({ n: 0 });

        const { whole, parts, joined } = await bothReads();

        expect(typeof parts?.document).toBe('string');
        expect(joined).toEqual(whole);
    });

    it('answers a playlist without channels complete, with no document', async () => {
        await upsertAppPlaylist(db, {
            _id: 'portal',
            title: 'Synthetic portal',
            serverUrl: 'https://portal.example.test',
            username: 'synthetic-user',
            password: 'synthetic-pass',
        });

        const { whole, parts, joined } = await bothReads('portal');

        expect(parts?.document).toBeNull();
        expect(parts?.channels).toBeNull();
        expect(parts?.playlist).toEqual(whole);
        expect(joined).toEqual(whole);
    });

    it.each([
        ['text that is not JSON', '{"playlist":{"items":['],
        ['channels that are not a list', '{"playlist":{"items":"none"}}'],
    ])(
        'answers a stored document with %s as the whole read does',
        async (_name, payload) => {
            await upsertAppPlaylist(db, m3u());
            sqlite
                .prepare('UPDATE playlist_payloads SET payload = ?')
                .run(payload);
            jest.spyOn(console, 'warn').mockImplementation(() => undefined);

            const { whole, parts } = await bothReads();

            expect(parts).toEqual({
                playlist: whole,
                document: null,
                channels: null,
            });
        }
    );

    it('answers null for a playlist that does not exist', async () => {
        await expect(getAppPlaylistSplit(db, 'missing')).resolves.toBeNull();
    });

    it('reports the same phases as the whole read, with the channel count', async () => {
        await upsertAppPlaylist(db, m3u());
        const phases: [string, PerformancePhaseMetadata | undefined][] = [];
        const capture: AppPlaylistGetPhaseCapture = {
            captureAsync: async (phase, execute, metadata) => {
                const result = await execute();
                phases.push([phase, metadata?.(result)]);
                return result;
            },
            captureSync: (phase, execute, metadata) => {
                const result = execute();
                phases.push([phase, metadata?.(result)]);
                return result;
            },
        };

        await getAppPlaylistSplit(db, 'list', capture);
        await getAppPlaylistSplit(db, 'missing', capture);

        expect(phases).toEqual([
            [APP_PLAYLIST_GET_PERFORMANCE_PHASE.SQLITE_READ, { itemCount: 1 }],
            [
                APP_PLAYLIST_GET_PERFORMANCE_PHASE.DESERIALIZE_PLAYLIST,
                { itemCount: 3 },
            ],
            [APP_PLAYLIST_GET_PERFORMANCE_PHASE.SQLITE_READ, { itemCount: 0 }],
        ]);
    });
});
