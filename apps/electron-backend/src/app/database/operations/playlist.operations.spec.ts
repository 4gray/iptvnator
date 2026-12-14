import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getPlaylist,
    parseAppPlaylist,
} from './playlist.operations';
import type { AppDatabase } from '../database.types';

function createPlaylistFavoriteChannelsDbMock(row: unknown | null) {
    const limit = jest.fn().mockResolvedValue(row ? [row] : []);
    const where = jest.fn().mockReturnValue({ limit });
    const leftJoin = jest.fn().mockReturnValue({ where });
    const from = jest.fn().mockReturnValue({ leftJoin, where });
    const select = jest.fn().mockReturnValue({ from });

    return {
        db: {
            select,
        } as unknown as AppDatabase,
        from,
        limit,
        select,
        where,
    };
}

/**
 * Runs `updatePlaylist` against Electron's native SQLite on the real
 * `playlists` table (create + column migrations), the way the database
 * worker executes it; the scenario prints one JSON document.
 */
function runPlaylistUpdateScenario(scenario: string): unknown {
    const operationsUrl = pathToFileURL(
        resolve(__dirname, 'playlist.operations.ts')
    ).href;
    const timezoneOperationsUrl = pathToFileURL(
        resolve(__dirname, 'playlist-server-timezone.operations.ts')
    ).href;
    const connectionUrl = pathToFileURL(
        resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { getAppPlaylist, getAppPlaylistMetas, updatePlaylist, upsertAppPlaylist, upsertAppPlaylists } = await import(${JSON.stringify(operationsUrl)});
        const { setPlaylistServerTimezone } = await import(${JSON.stringify(timezoneOperationsUrl)});
        const { __databaseConnectionTestHooks } = await import(${JSON.stringify(connectionUrl)});
        const sqlite = new Database(':memory:');
        const statements = [
            ...__databaseConnectionTestHooks.createTableStatements,
            ...__databaseConnectionTestHooks.columnMigrationStatements,
        ].filter((statement) => /TABLE IF NOT EXISTS playlist(s|_payloads|_document_meta)\\b|ALTER TABLE playlists\\b/.test(statement));
        for (const statement of statements) {
            try { sqlite.exec(statement); } catch { /* column already in the base table */ }
        }
        const db = drizzle(sqlite, { schema });
        ${scenario}
        sqlite.close();
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

describe('playlist.operations', () => {
    it('hydrates updateDate from lastUpdated when payload is stale', async () => {
        const parsed = parseAppPlaylist({
            id: 'playlist-1',
            name: 'Refresh Xtream Source',
            serverUrl: 'http://localhost:8080',
            username: 'demo',
            password: 'secret',
            dateCreated: '2026-04-03T08:00:00.000Z',
            lastUpdated: '2026-04-03T11:15:00.000Z',
            type: 'xtream',
            autoRefresh: false,
            count: 0,
            importDate: '2026-04-03T08:00:00.000Z',
            payload: JSON.stringify({
                _id: 'playlist-1',
                title: 'Refresh Xtream Source',
                count: 0,
                importDate: '2026-04-03T08:00:00.000Z',
                autoRefresh: false,
                serverUrl: 'http://localhost:8080',
                username: 'demo',
                password: 'secret',
            }),
        } as any);

        expect(parsed).toEqual(
            expect.objectContaining({
                _id: 'playlist-1',
                updateDate: new Date('2026-04-03T11:15:00.000Z').getTime(),
            })
        );
    });

    it('projects the persisted server timezone from the payload onto DB_GET_PLAYLIST rows', async () => {
        const row = {
            id: 'playlist-1',
            name: 'Xtream Source',
            serverUrl: 'http://localhost:8080',
            username: 'demo',
            password: 'secret',
            type: 'xtream',
            payload: JSON.stringify({
                _id: 'playlist-1',
                title: 'Xtream Source',
                serverTimezone: 'Europe/London',
            }),
        };
        const { db } = createPlaylistFavoriteChannelsDbMock(row);

        await expect(getPlaylist(db, 'playlist-1')).resolves.toEqual({
            ...row,
            serverTimezone: 'Europe/London',
        });
    });

    it('returns DB_GET_PLAYLIST rows untouched when the payload carries no server timezone', async () => {
        const row = {
            id: 'playlist-1',
            name: 'Xtream Source',
            type: 'xtream',
            payload: JSON.stringify({ _id: 'playlist-1', serverTimezone: ' ' }),
        };
        const { db } = createPlaylistFavoriteChannelsDbMock(row);

        await expect(getPlaylist(db, 'playlist-1')).resolves.toBe(row);
        await expect(
            getPlaylist(createPlaylistFavoriteChannelsDbMock(null).db, 'gone')
        ).resolves.toBeNull();
    });

    it('drops the persisted server timezone atomically when DB_UPDATE_PLAYLIST moves the source to another server', () => {
        // Runs the real UPDATE against Electron's SQLite: the invalidation is
        // one CASE/json_remove expression inside the statement, never a
        // read-modify-write that could hand a concurrent upsert's newer
        // payload back to the past.
        const rows = runPlaylistUpdateScenario(`
            const seed = (id, serverUrl, payload) => sqlite.prepare(
                'INSERT INTO playlists (id, name, serverUrl, type, payload) VALUES (?, ?, ?, ?, ?)'
            ).run(id, id, serverUrl, 'xtream', payload);
            seed('moved', 'http://old.example', JSON.stringify({ _id: 'moved', serverTimezone: 'Europe/London', favorites: ['1'] }));
            seed('renamed', 'http://old.example', JSON.stringify({ _id: 'renamed', serverTimezone: 'Europe/London' }));
            seed('no-clock', 'http://old.example', JSON.stringify({ _id: 'no-clock' }));
            seed('broken', 'http://old.example', 'not json');
            seed('null-url', null, JSON.stringify({ _id: 'null-url', serverTimezone: 'UTC' }));
            seed('untouched', 'http://old.example', JSON.stringify({ _id: 'untouched', serverTimezone: 'UTC' }));
            await updatePlaylist(db, 'moved', { name: 'Moved', serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'renamed', { name: 'Renamed', serverUrl: 'http://old.example' });
            await updatePlaylist(db, 'no-clock', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'broken', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'null-url', { serverUrl: 'http://new.example' });
            await updatePlaylist(db, 'untouched', { name: 'Only renamed' });
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, name, serverUrl, payload FROM playlists').all().map((row) => [row.id, row])
            );
            process.stdout.write(JSON.stringify(rows));
        `);

        expect(rows).toEqual({
            moved: {
                id: 'moved',
                name: 'Moved',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'moved', favorites: ['1'] }),
            },
            renamed: {
                id: 'renamed',
                name: 'Renamed',
                serverUrl: 'http://old.example',
                payload: JSON.stringify({
                    _id: 'renamed',
                    serverTimezone: 'Europe/London',
                }),
            },
            'no-clock': {
                id: 'no-clock',
                name: 'no-clock',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'no-clock' }),
            },
            broken: {
                id: 'broken',
                name: 'broken',
                serverUrl: 'http://new.example',
                payload: 'not json',
            },
            'null-url': {
                id: 'null-url',
                name: 'null-url',
                serverUrl: 'http://new.example',
                payload: JSON.stringify({ _id: 'null-url' }),
            },
            untouched: {
                id: 'untouched',
                name: 'Only renamed',
                serverUrl: 'http://old.example',
                payload: JSON.stringify({
                    _id: 'untouched',
                    serverTimezone: 'UTC',
                }),
            },
        });
    });

    it('records the learned panel timezone with one conditional UPDATE guarded by the row connection (issue #1562)', () => {
        const result = runPlaylistUpdateScenario(`
            const conn = { serverUrl: 'http://panel.example', username: 'u', password: 'p' };
            const seed = (id, serverUrl, payload) => sqlite.prepare(
                'INSERT INTO playlists (id, name, serverUrl, username, password, type, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'
            ).run(id, id, serverUrl, 'u', 'p', 'xtream', payload);
            seed('fresh', conn.serverUrl, JSON.stringify({ _id: 'fresh', favorites: ['1'] }));
            seed('same', conn.serverUrl, JSON.stringify({ _id: 'same', serverTimezone: 'Europe/London' }));
            seed('moved', 'http://other.example', JSON.stringify({ _id: 'moved' }));
            seed('legacy', conn.serverUrl, null);
            seed('broken', conn.serverUrl, 'not json');
            const results = {
                fresh: await setPlaylistServerTimezone(db, 'fresh', conn, 'Europe/London'),
                same: await setPlaylistServerTimezone(db, 'same', conn, 'Europe/London'),
                moved: await setPlaylistServerTimezone(db, 'moved', conn, 'Europe/London'),
                legacy: await setPlaylistServerTimezone(db, 'legacy', conn, 'UTC+03:00'),
                broken: await setPlaylistServerTimezone(db, 'broken', conn, 'Europe/London'),
                missing: await setPlaylistServerTimezone(db, 'missing', conn, 'Europe/London'),
            };
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, payload FROM playlists').all().map((row) => [row.id, row.payload])
            );
            process.stdout.write(JSON.stringify({ results, rows }));
        `) as {
            results: Record<string, { updated: boolean }>;
            rows: Record<string, string | null>;
        };

        expect(result.results).toEqual({
            fresh: { updated: true },
            same: { updated: false },
            moved: { updated: false },
            legacy: { updated: true },
            broken: { updated: false },
            missing: { updated: false },
        });
        expect(result.rows).toEqual({
            fresh: JSON.stringify({
                _id: 'fresh',
                favorites: ['1'],
                serverTimezone: 'Europe/London',
            }),
            same: JSON.stringify({
                _id: 'same',
                serverTimezone: 'Europe/London',
            }),
            moved: JSON.stringify({ _id: 'moved' }),
            legacy: JSON.stringify({ serverTimezone: 'UTC+03:00' }),
            broken: 'not json',
        });
    });

    it('keeps the stored panel timezone when a clockless full upsert lands after it on the same connection (issue #1562)', () => {
        const result = runPlaylistUpdateScenario(`
            const conn = { serverUrl: 'http://panel.example', username: 'u', password: 'p' };
            const stale = (id, extra = {}) => ({ _id: id, title: id, ...conn, type: 'xtream', favorites: ['1'], ...extra });
            for (const id of ['kept', 'moved', 'own-clock', 'batch']) {
                await upsertAppPlaylist(db, stale(id));
                await setPlaylistServerTimezone(db, id, conn, 'Europe/London');
            }
            // Snapshots read BEFORE the clock landed, written after it.
            await upsertAppPlaylist(db, stale('kept', { favorites: ['1', '2'] }));
            await upsertAppPlaylist(db, stale('moved', { serverUrl: 'http://other.example' }));
            await upsertAppPlaylist(db, stale('own-clock', { serverTimezone: 'UTC+03:00' }));
            await upsertAppPlaylists(db, [stale('batch', { favorites: ['9'] })]);
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, serverUrl, payload FROM playlists').all()
                    .map((row) => [row.id, { serverUrl: row.serverUrl, payload: JSON.parse(row.payload) }])
            );
            process.stdout.write(JSON.stringify(rows));
        `) as Record<
            string,
            { serverUrl: string; payload: Record<string, unknown> }
        >;

        expect(result['kept'].payload).toEqual(
            expect.objectContaining({
                favorites: ['1', '2'],
                serverTimezone: 'Europe/London',
            })
        );
        expect(result['batch'].payload).toEqual(
            expect.objectContaining({
                favorites: ['9'],
                serverTimezone: 'Europe/London',
            })
        );
        expect(result['own-clock'].payload.serverTimezone).toBe('UTC+03:00');
        expect(result['moved'].serverUrl).toBe('http://other.example');
        expect(result['moved'].payload).not.toHaveProperty('serverTimezone');
    });

    it('clears the optional columns a full upsert leaves empty, so a cleared field stays cleared', () => {
        // The codec maps an empty value to `undefined`, which ON CONFLICT DO
        // UPDATE skips; reads prefer the column, so the old value would come
        // back. Covers the single and batch writers and both conflict-update
        // shapes (a clockless document and one that carries its own clock).
        const ids = ['single', 'batch', 'with-clock'];
        const result = runPlaylistUpdateScenario(`
            const source = (id, extra = {}) => ({
                _id: id,
                title: id,
                type: 'm3u-url',
                url: 'http://example.com/list.m3u',
                userAgent: 'Agent/1',
                referrer: 'http://ref.example',
                origin: 'http://origin.example',
                username: 'demo',
                password: 'secret',
                filePath: '/playlists/list.m3u',
                manualEpgUrls: ['http://epg.example/manual.xml'],
                favorites: ['1'],
                ...(id === 'with-clock' ? { serverTimezone: 'UTC' } : {}),
                ...extra,
            });
            const cleared = {
                userAgent: '',
                referrer: '   ',
                origin: '',
                username: '',
                password: '',
                filePath: undefined,
                manualEpgUrls: undefined,
            };
            for (const id of ${JSON.stringify(ids)}) {
                await upsertAppPlaylist(db, source(id));
            }
            await upsertAppPlaylist(db, source('single', cleared));
            await upsertAppPlaylists(db, [source('batch', cleared)]);
            await upsertAppPlaylist(db, source('with-clock', cleared));
            const docs = {};
            for (const id of ${JSON.stringify(ids)}) {
                docs[id] = await getAppPlaylist(db, id);
            }
            const metas = Object.fromEntries(
                (await getAppPlaylistMetas(db)).map((meta) => [meta._id, meta])
            );
            const rows = Object.fromEntries(
                sqlite.prepare('SELECT id, date_created FROM playlists').all()
                    .map((row) => [row.id, row.date_created])
            );
            process.stdout.write(JSON.stringify({ docs, metas, rows }));
        `) as {
            docs: Record<string, Record<string, unknown>>;
            metas: Record<string, Record<string, unknown>>;
            rows: Record<string, string | null>;
        };

        for (const id of ids) {
            // Metadata reads see only the columns; the full read merges the
            // payload in. Both must lose every cleared field.
            for (const playlist of [result.docs[id], result.metas[id]]) {
                expect(playlist).toEqual(
                    expect.objectContaining({
                        _id: id,
                        title: id,
                        url: 'http://example.com/list.m3u',
                        favorites: ['1'],
                        manualEpgUrls: [],
                    })
                );
                for (const field of [
                    'userAgent',
                    'referrer',
                    'origin',
                    'username',
                    'password',
                    'filePath',
                ]) {
                    expect(playlist).not.toHaveProperty(field);
                }
            }
            expect(result.rows[id]).toEqual(expect.any(String));
        }
        expect(result.docs['with-clock']['serverTimezone']).toBe('UTC');
    });

    it('loads app playlist metadata without selecting the large payload column', async () => {
        const from = jest.fn().mockResolvedValue([
            {
                id: 'playlist-meta',
                name: 'Metadata Playlist',
                type: 'm3u-url',
                dateCreated: '2026-04-01T00:00:00.000Z',
                lastUpdated: null,
                count: 2,
                importDate: '2026-04-01T00:00:00.000Z',
                favorites: JSON.stringify(['channel-1']),
                recentlyViewed: JSON.stringify([{ id: 'recent-1' }]),
                epgUrls: JSON.stringify(['https://example.com/enabled.xml']),
                detectedEpgUrls: JSON.stringify([
                    'https://example.com/enabled.xml',
                    'https://example.com/detected-only.xml',
                ]),
                manualEpgUrls: JSON.stringify([
                    'https://example.com/manual.xml',
                ]),
                disabledEpgUrls: JSON.stringify([
                    'https://example.com/disabled.xml',
                ]),
                autoRefresh: false,
                url: 'https://example.com/list.m3u',
            },
        ]);
        const select = jest.fn().mockReturnValue({ from });
        const db = {
            select,
        } as unknown as AppDatabase;

        await expect(getAppPlaylistMetas(db)).resolves.toEqual([
            expect.objectContaining({
                _id: 'playlist-meta',
                title: 'Metadata Playlist',
                count: 2,
                favorites: ['channel-1'],
                recentlyViewed: [{ id: 'recent-1' }],
                epgUrls: ['https://example.com/enabled.xml'],
                detectedEpgUrls: [
                    'https://example.com/enabled.xml',
                    'https://example.com/detected-only.xml',
                ],
                manualEpgUrls: ['https://example.com/manual.xml'],
                disabledEpgUrls: ['https://example.com/disabled.xml'],
                url: 'https://example.com/list.m3u',
            }),
        ]);
        expect(select).toHaveBeenCalledWith(
            expect.not.objectContaining({
                payload: expect.anything(),
            })
        );
    });

    it('exposes only the Stalker visibility map in metadata without loading catalog payloads', () => {
        const result = runPlaylistUpdateScenario(`
            const hidden = { itv: ['reused'], series: ['reused'] };
            await upsertAppPlaylist(db, { _id: 'synthetic-portal', macAddress: '00:00:00:00:00:00', hiddenStalkerCategories: hidden, stalkerToken: 'synthetic-session' });
            await upsertAppPlaylist(db, { _id: 'synthetic-text', hiddenStalkerCategories: hidden });
            const metas = await getAppPlaylistMetas(db);
            process.stdout.write(JSON.stringify(metas.map(row => ({ id: row._id, hidden: row.hiddenStalkerCategories, token: row.stalkerToken }))));
        `);
        expect(result).toEqual([
            {
                id: 'synthetic-portal',
                hidden: { itv: ['reused'], series: ['reused'] },
            },
            { id: 'synthetic-text' },
        ]);
    });

    it('maps the extracted Stalker connection fields onto metadata', async () => {
        const stalkerRow = (id: string, stalkerConnection: string | null) => ({
            id,
            name: id,
            type: 'stalker',
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'http://portal.example.com/portal.php',
            stalkerConnection,
        });
        const from = jest.fn().mockResolvedValue([
            stalkerRow(
                'token',
                JSON.stringify({
                    isFullStalkerPortal: 'true',
                    stalkerSerialNumber: 'SYNTHETICSN01',
                    stalkerDeviceId1: null,
                })
            ),
            stalkerRow(
                'token-free',
                JSON.stringify({ isFullStalkerPortal: 'false' })
            ),
            stalkerRow('legacy', JSON.stringify({ isFullStalkerPortal: null })),
            stalkerRow('unreadable', null),
        ]);
        const db = {
            select: jest.fn().mockReturnValue({ from }),
        } as unknown as AppDatabase;

        const metas = (await getAppPlaylistMetas(db)) as Record<
            string,
            unknown
        >[];

        expect(metas[0]).toMatchObject({
            isFullStalkerPortal: true,
            stalkerSerialNumber: 'SYNTHETICSN01',
        });
        expect(metas[0]).not.toHaveProperty('stalkerDeviceId1');
        expect(metas[1]).toMatchObject({ isFullStalkerPortal: false });
        expect(metas[2]).not.toHaveProperty('isFullStalkerPortal');
        expect(metas[3]).not.toHaveProperty('isFullStalkerPortal');
    });

    it('keeps the Stalker portal mode and device identity in metadata', () => {
        const result = runPlaylistUpdateScenario(`
            await upsertAppPlaylist(db, { _id: 'token-panel', macAddress: '00:1A:79:00:00:01', portalUrl: 'http://portal.example.com/portal.php', isFullStalkerPortal: true, stalkerSerialNumber: 'SYNTHETICSN01', stalkerDeviceId1: 'synthetic-device', stalkerToken: 'synthetic-session' });
            await upsertAppPlaylist(db, { _id: 'token-free-panel', macAddress: '00:1A:79:00:00:02', portalUrl: 'http://portal.example.com/stalker_portal/c/', isFullStalkerPortal: false });
            await upsertAppPlaylist(db, { _id: 'legacy-panel', macAddress: '00:1A:79:00:00:03', portalUrl: 'http://portal.example.com/portal.php' });
            const metas = await getAppPlaylistMetas(db);
            process.stdout.write(JSON.stringify(metas.map(row => ({ id: row._id, full: row.isFullStalkerPortal, serial: row.stalkerSerialNumber, device: row.stalkerDeviceId1, device2: row.stalkerDeviceId2, token: row.stalkerToken }))));
        `);
        expect(result).toEqual([
            {
                id: 'token-panel',
                full: true,
                serial: 'SYNTHETICSN01',
                device: 'synthetic-device',
            },
            { id: 'token-free-panel', full: false },
            { id: 'legacy-panel' },
        ]);
    });

    it('resolves M3U favorite channels in the worker without returning the full playlist payload', async () => {
        const firstChannel = {
            id: 'channel-1',
            name: 'Channel One',
            url: 'https://example.com/stream-1.m3u8',
            tvg: {
                id: 'tvg-1',
                name: 'Channel One',
                logo: 'https://example.com/logo-1.png',
            },
        };
        const secondChannel = {
            id: 'channel-2',
            name: 'Channel Two',
            url: 'https://example.com/stream-2.m3u8',
            tvg: {
                id: 'tvg-2',
                name: 'Channel Two',
                logo: 'https://example.com/logo-2.png',
            },
        };
        const { db } = createPlaylistFavoriteChannelsDbMock({
            id: 'playlist-1',
            favorites: JSON.stringify([
                'https://example.com/stream-2.m3u8',
                'channel-1',
                'missing-channel',
            ]),
            payload: JSON.stringify({
                playlist: {
                    items: [firstChannel, secondChannel],
                },
            }),
        });

        await expect(
            getAppPlaylistFavoriteChannels(db, 'playlist-1')
        ).resolves.toEqual([
            {
                favoriteId: 'https://example.com/stream-2.m3u8',
                favoriteIndex: 0,
                channel: secondChannel,
            },
            {
                favoriteId: 'channel-1',
                favoriteIndex: 1,
                channel: firstChannel,
            },
        ]);
    });

    it('resolves all distinct favorites even when earlier entries share a favorited URL', async () => {
        const firstCopy = {
            id: 'ch-a-1',
            name: 'Channel A Primary',
            url: 'https://example.com/stream-a.m3u8',
            group: { title: 'Live' },
            tvg: { id: 'a', name: 'Channel A', logo: '' },
        };
        const secondCopy = {
            id: 'ch-a-2',
            name: 'Channel A Backup',
            url: 'https://example.com/stream-a.m3u8',
            group: { title: 'Live' },
            tvg: { id: 'a', name: 'Channel A', logo: '' },
        };
        const secondFavorite = {
            id: 'ch-b',
            name: 'Channel B',
            url: 'https://example.com/stream-b.m3u8',
            group: { title: 'Live' },
            tvg: { id: 'b', name: 'Channel B', logo: '' },
        };
        const { db } = createPlaylistFavoriteChannelsDbMock({
            id: 'playlist-dup',
            favorites: JSON.stringify([
                'https://example.com/stream-a.m3u8',
                'https://example.com/stream-b.m3u8',
            ]),
            payload: JSON.stringify({
                playlist: {
                    items: [firstCopy, secondCopy, secondFavorite],
                },
            }),
        });

        await expect(
            getAppPlaylistFavoriteChannels(db, 'playlist-dup')
        ).resolves.toEqual([
            {
                favoriteId: 'https://example.com/stream-a.m3u8',
                favoriteIndex: 0,
                channel: firstCopy,
            },
            {
                favoriteId: 'https://example.com/stream-b.m3u8',
                favoriteIndex: 1,
                channel: secondFavorite,
            },
        ]);
    });
});
