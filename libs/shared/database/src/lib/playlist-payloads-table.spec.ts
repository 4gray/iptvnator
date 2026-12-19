import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPlaylistPayloadMove } from './testing/playlist-payload-move-assertions';
import {
    PLAYLIST_PAYLOADS_TABLE_SQL,
    isPlaylistPayloadTableEnabled,
    reconcilePlaylistPayloadTable,
    storesPayloadExternally,
} from './playlist-payloads-table';

describe('playlist_payloads', () => {
    let sqlite: Database.Database;
    const rows = () =>
        sqlite
            .prepare(
                `SELECT playlists.id AS id, playlists.payload AS inline, moved.payload AS moved
                 FROM playlists LEFT JOIN playlist_payloads AS moved
                   ON moved.playlist_id = playlists.id ORDER BY playlists.id`
            )
            .all();

    beforeEach(() => {
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(
            'CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, favorites TEXT, payload TEXT)'
        );
        sqlite.exec(PLAYLIST_PAYLOADS_TABLE_SQL);
        const insert = sqlite.prepare(
            `INSERT INTO playlists VALUES (?, 'Synthetic', ?, '["kept"]', ?)`
        );
        insert.run('file', 'm3u-file', '{"list":"file"}');
        insert.run('text', 'm3u-text', '{"list":"text"}');
        insert.run('url', 'm3u-url', null);
        insert.run('portal', 'xtream', '{"serverTimezone":"UTC"}');
        insert.run('stalker', 'stalker', '{"portal":true}');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        sqlite.close();
    });

    it('moves M3U documents only, once, and keeps every other column', () => {
        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('moved');

        expect(rows()).toEqual([
            { id: 'file', inline: null, moved: '{"list":"file"}' },
            { id: 'portal', inline: '{"serverTimezone":"UTC"}', moved: null },
            { id: 'stalker', inline: '{"portal":true}', moved: null },
            { id: 'text', inline: null, moved: '{"list":"text"}' },
            { id: 'url', inline: null, moved: null },
        ]);
        expect(
            sqlite.prepare('SELECT DISTINCT favorites FROM playlists').all()
        ).toEqual([{ favorites: '["kept"]' }]);
        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('unchanged');
    });

    it('lets a newer document in the row replace the moved copy', () => {
        reconcilePlaylistPayloadTable(sqlite, true);
        sqlite.exec(
            `UPDATE playlists SET payload = '{"list":"newer"}' WHERE id = 'file'`
        );

        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('moved');
        expect(rows()[0]).toEqual({
            id: 'file',
            inline: null,
            moved: '{"list":"newer"}',
        });
    });

    it('moves nothing when disabled and drops a copy the row supersedes', () => {
        expect(reconcilePlaylistPayloadTable(sqlite, false)).toBe('unchanged');
        reconcilePlaylistPayloadTable(sqlite, true);
        sqlite.exec(
            `UPDATE playlists SET payload = '{"list":"newer"}' WHERE id = 'file'`
        );

        expect(reconcilePlaylistPayloadTable(sqlite, false)).toBe('moved');
        expect(rows().slice(0, 1)).toEqual([
            { id: 'file', inline: '{"list":"newer"}', moved: null },
        ]);
        // A moved document with nothing newer in the row stays readable.
        expect(rows()[3]).toEqual({
            id: 'text',
            inline: null,
            moved: '{"list":"text"}',
        });
    });

    it('removes the document when its playlist is deleted', () => {
        reconcilePlaylistPayloadTable(sqlite, true);
        sqlite.exec(`DELETE FROM playlists WHERE id = 'file'`);

        expect(
            sqlite.prepare('SELECT playlist_id FROM playlist_payloads').all()
        ).toEqual([{ playlist_id: 'text' }]);
    });

    it('rolls back and reports a failed move', () => {
        const before = rows();
        sqlite.exec(
            `CREATE TRIGGER fail_move BEFORE UPDATE OF payload ON playlists
             BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`
        );
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('failed');
        expect(rows()).toEqual(before);
        expect(warn).toHaveBeenCalledTimes(1);

        sqlite.exec('DROP TABLE playlist_payloads');
        expect(reconcilePlaylistPayloadTable(sqlite, true)).toBe('failed');
    });

    it.each([
        [
            'with',
            "INSERT INTO playlists VALUES ('m3u', 'Synthetic', 'm3u-url', '[]', '{\"list\":\"m3u\"}')",
        ],
        ['without', "DELETE FROM playlists WHERE type LIKE 'm3u-%'"],
    ])(
        'passes the upgrade assertions %s an M3U document',
        async (_label, prepare) => {
            const directory = mkdtempSync(join(tmpdir(), 'payload-move-'));
            const filename = join(directory, 'synthetic.db');
            try {
                await sqlite.backup(filename);
                const seeded = new Database(filename);
                seeded.exec(
                    "UPDATE playlists SET payload = NULL WHERE type LIKE 'm3u-%'"
                );
                seeded.exec(prepare);
                seeded.close();
                const restart = jest.fn(async () => undefined);

                await assertPlaylistPayloadMove(() => {
                    const connection = new Database(filename);
                    connection.pragma('foreign_keys = ON');
                    return connection;
                }, restart);

                expect(restart).toHaveBeenCalledTimes(2);
            } finally {
                rmSync(directory, { recursive: true, force: true });
            }
        }
    );

    it('uses the environment by default and survives a non-Error failure', () => {
        const env = { ...process.env };
        delete env['IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'];
        jest.replaceProperty(process, 'env', env);
        expect(isPlaylistPayloadTableEnabled()).toBe(true);
        expect(storesPayloadExternally('m3u-file')).toBe(true);
        expect(reconcilePlaylistPayloadTable(sqlite)).toBe('moved');

        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const broken = {
            prepare: () => {
                throw 'synthetic';
            },
        } as unknown as Database.Database;
        expect(reconcilePlaylistPayloadTable(broken, true)).toBe('failed');
        expect(warn).toHaveBeenCalledWith(
            '[DB]',
            'playlist document reconcile failed:',
            'unknown error'
        );
    });

    it('is controlled by the kill switch and applies to M3U types only', () => {
        expect(isPlaylistPayloadTableEnabled({})).toBe(true);
        expect(
            isPlaylistPayloadTableEnabled({
                IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE: '1',
            })
        ).toBe(false);
        expect(storesPayloadExternally('m3u-url', true)).toBe(true);
        expect(storesPayloadExternally('m3u-url', false)).toBe(false);
        expect(storesPayloadExternally('xtream', true)).toBe(false);
        expect(storesPayloadExternally(null, true)).toBe(false);
    });
});
