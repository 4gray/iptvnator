import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { closeDatabase, initDatabase } from '../connection';
import { reconcilePlaylistPayloadTable } from '../playlist-payloads-table';

function playlistsWithoutPayload(sqlite: Database.Database) {
    const columns = (
        sqlite.pragma('table_info(playlists)') as { name: string }[]
    )
        .map(({ name }) => name)
        .filter((name) => name !== 'payload');
    return sqlite
        .prepare(
            `SELECT ${columns.map((name) => `"${name}"`).join(', ')} FROM playlists ORDER BY id`
        )
        .all();
}

const documents = (sqlite: Database.Database) =>
    sqlite
        .prepare(
            `SELECT playlists.id AS id, playlists.payload AS inline, stored.payload AS moved
             FROM playlists LEFT JOIN playlist_payloads AS stored
               ON stored.playlist_id = playlists.id
             ORDER BY playlists.id`
        )
        .all() as { id: string; inline: string | null; moved: string | null }[];

/**
 * The desktop app's step after `initDatabase()`: an upgraded profile's M3U
 * document moves to `playlist_payloads`, nothing else in the row changes,
 * and later starts find nothing left to do.
 */
export async function assertPlaylistPayloadMove(
    databasePath: string
): Promise<void> {
    await initDatabase();
    closeDatabase();
    const sqlite = new Database(databasePath);
    sqlite.pragma('foreign_keys = ON');
    try {
        const before = documents(sqlite);
        const m3u = before.find(({ id }) => id === 'm3u');
        const columnsBefore = playlistsWithoutPayload(sqlite);
        const violations = sqlite.pragma('foreign_key_check');

        assert.equal(
            reconcilePlaylistPayloadTable(sqlite, true),
            m3u ? 'moved' : 'unchanged'
        );
        assert.deepEqual(
            documents(sqlite),
            before.map((row) =>
                row.id === 'm3u'
                    ? { id: row.id, inline: null, moved: row.inline }
                    : row
            ),
            'only the M3U document moves'
        );
        assert.deepEqual(playlistsWithoutPayload(sqlite), columnsBefore);
        assert.equal(reconcilePlaylistPayloadTable(sqlite, true), 'unchanged');
        assert.deepEqual(sqlite.pragma('foreign_key_check'), violations);
        assert.deepEqual(sqlite.pragma('integrity_check'), [
            { integrity_check: 'ok' },
        ]);
        const moved = documents(sqlite);
        sqlite.close();

        // The next start's migrations (payload-last rebuild included) keep it.
        await initDatabase();
        closeDatabase();
        const restarted = new Database(databasePath);
        try {
            assert.deepEqual(documents(restarted), moved);
            assert.equal(
                reconcilePlaylistPayloadTable(restarted, true),
                'unchanged'
            );
        } finally {
            restarted.close();
        }
    } finally {
        if (sqlite.open) sqlite.close();
    }
}
