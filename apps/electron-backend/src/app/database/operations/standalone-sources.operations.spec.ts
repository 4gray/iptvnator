import Database from 'better-sqlite3';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Playlist } from '@iptvnator/shared/interfaces';
import { sourceFromPlaylist } from '@iptvnator/shared/interfaces/source-definition';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import {
    countStandaloneSources,
    readStandaloneSources,
} from './standalone-sources.operations';

jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: jest.fn(),
}));

describe('read-only import from an original SQLite profile', () => {
    let directory: string;
    let filename: string;
    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-original-sources-'));
        filename = join(directory, 'databases', 'iptvnator.db');
        (getIptvnatorDataRoot as jest.Mock).mockReturnValue(directory);
    });
    afterEach(() => rmSync(directory, { recursive: true, force: true }));

    it('counts every configured source without reading channel payloads or migrating', () => {
        expect(countStandaloneSources(Database)).toBe(0);
        expect(existsSync(filename)).toBe(false);
        mkdirSync(join(directory, 'databases'));
        const db = new Database(filename);
        db.exec(
            "CREATE TABLE playlists (id TEXT PRIMARY KEY, type TEXT); INSERT INTO playlists VALUES ('a','m3u-file'),('b','stalker'),('c','xtream')"
        );
        db.close();
        const original = readFileSync(filename);
        expect(countStandaloneSources(Database)).toBe(3);
        expect(readFileSync(filename)).toEqual(original);
    });

    it('reads historical snake-case columns and portable M3U without changing the original database', () => {
        mkdirSync(join(directory, 'databases'));
        const sqlite = new Database(filename);
        sqlite.exec(
            'CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, type TEXT, server_url TEXT, username TEXT, password TEXT, favorites TEXT, payload TEXT)'
        );
        sqlite
            .prepare('INSERT INTO playlists VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(
                'xtream',
                'Original portal',
                'xtream',
                'https://panel.test',
                'user',
                'synthetic-secret',
                '["local-favorite"]',
                null
            );
        sqlite
            .prepare('INSERT INTO playlists VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(
                'file',
                'Original file',
                'm3u-file',
                null,
                null,
                null,
                '[]',
                JSON.stringify({
                    filePath: '/another-device/list.m3u',
                    playlist: {
                        header: { raw: '#EXTM3U' },
                        items: [
                            {
                                raw: '#EXTINF:-1,Portable\nhttps://media.test/one',
                            },
                        ],
                    },
                })
            );
        sqlite.close();
        const original = readFileSync(filename);
        const rows = readStandaloneSources(Database);
        expect(rows[0]).toMatchObject({
            _id: 'xtream',
            title: 'Original portal',
            serverUrl: 'https://panel.test',
            favorites: ['local-favorite'],
        });
        expect(
            sourceFromPlaylist(rows[0] as unknown as Playlist)
        ).not.toHaveProperty('favorites');
        expect(
            sourceFromPlaylist(rows[1] as unknown as Playlist)
        ).toMatchObject({
            kind: 'm3u-text',
            rawM3u: '#EXTM3U\n#EXTINF:-1,Portable\nhttps://media.test/one',
        });
        expect(readFileSync(filename)).toEqual(original);
    });

    it('applies fields saved without the channels over the stored document', () => {
        mkdirSync(join(directory, 'databases'));
        const sqlite = new Database(filename);
        sqlite.exec(
            'CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, type TEXT, favorites TEXT, payload TEXT)'
        );
        sqlite.exec(
            'CREATE TABLE playlist_payloads (playlist_id TEXT PRIMARY KEY, payload TEXT NOT NULL)'
        );
        sqlite.exec(
            'CREATE TABLE playlist_document_meta (playlist_id TEXT PRIMARY KEY, meta TEXT NOT NULL)'
        );
        sqlite
            .prepare(
                "INSERT INTO playlists VALUES ('edited', 'Original text', 'm3u-text', '[]', NULL)"
            )
            .run();
        sqlite.prepare('INSERT INTO playlist_payloads VALUES (?, ?)').run(
            'edited',
            JSON.stringify({
                title: 'Original text',
                playlist: { items: [{ name: 'Synthetic channel' }] },
            })
        );
        sqlite
            .prepare('INSERT INTO playlist_document_meta VALUES (?, ?)')
            .run(
                'edited',
                JSON.stringify({ title: 'Renamed text', playlist: {} })
            );
        sqlite.close();

        expect(readStandaloneSources(Database)).toEqual([
            expect.objectContaining({
                title: 'Renamed text',
                playlist: { items: [{ name: 'Synthetic channel' }] },
            }),
        ]);
    });

    it('reads an M3U document the desktop app moved out of the playlists row', () => {
        mkdirSync(join(directory, 'databases'));
        const sqlite = new Database(filename);
        sqlite.exec(
            'CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, type TEXT, favorites TEXT, payload TEXT)'
        );
        sqlite.exec(
            'CREATE TABLE playlist_payloads (playlist_id TEXT PRIMARY KEY, payload TEXT NOT NULL)'
        );
        const document = (name: string) =>
            JSON.stringify({
                playlist: {
                    header: { raw: '#EXTM3U' },
                    items: [
                        { raw: `#EXTINF:-1,${name}\nhttps://media.test/one` },
                    ],
                },
            });
        const playlist = sqlite.prepare(
            "INSERT INTO playlists VALUES (?, 'Original text', 'm3u-text', '[]', ?)"
        );
        playlist.run('moved', null);
        // Written by an older release after the move: the row is newer.
        playlist.run('refreshed', document('Refreshed'));
        const moved = sqlite.prepare(
            'INSERT INTO playlist_payloads VALUES (?, ?)'
        );
        moved.run('moved', document('Moved'));
        moved.run('refreshed', document('Stale'));
        sqlite.close();

        const rows = readStandaloneSources(Database);

        expect(
            rows.map(
                (row) =>
                    (
                        sourceFromPlaylist(row as unknown as Playlist) as {
                            rawM3u?: string;
                        }
                    ).rawM3u
            )
        ).toEqual([
            '#EXTM3U\n#EXTINF:-1,Moved\nhttps://media.test/one',
            '#EXTM3U\n#EXTINF:-1,Refreshed\nhttps://media.test/one',
        ]);
        expect(rows[0]).not.toHaveProperty('movedPayload');
    });

    it('does not create an empty database when there is no original profile', () => {
        expect(readStandaloneSources(Database)).toEqual([]);
        expect(existsSync(filename)).toBe(false);
    });

    it('reports an unreadable original instead of importing an apparently empty library', () => {
        mkdirSync(join(directory, 'databases'));
        writeFileSync(filename, 'invalid-sqlite');
        expect(() => readStandaloneSources(Database)).toThrow();
        expect(readFileSync(filename, 'utf8')).toBe('invalid-sqlite');
    });
});
