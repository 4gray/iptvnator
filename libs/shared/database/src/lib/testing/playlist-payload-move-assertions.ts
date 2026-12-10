import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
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

/**
 * Rows compared by value. Strict deep equality also compares prototypes,
 * and rows built by the native module inside a Jest sandbox do not always
 * share the sandbox's `Object.prototype`.
 */
function assertSameRows(
    actual: unknown,
    expected: unknown,
    message?: string
): void {
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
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
 * and later starts find nothing left to do. `open` returns a connection to
 * the profile; `restart` runs the next start's initialization.
 */
export async function assertPlaylistPayloadMove(
    open: () => Database.Database,
    restart: () => Promise<void>
): Promise<void> {
    await restart();
    const sqlite = open();
    let moved: ReturnType<typeof documents>;
    try {
        const before = documents(sqlite);
        const m3u = before.find(({ id }) => id === 'm3u');
        const columnsBefore = playlistsWithoutPayload(sqlite);
        const violations = sqlite.pragma('foreign_key_check');

        assert.equal(
            reconcilePlaylistPayloadTable(sqlite, true),
            m3u ? 'moved' : 'unchanged'
        );
        assertSameRows(
            documents(sqlite),
            before.map((row) =>
                row.id === 'm3u'
                    ? { id: row.id, inline: null, moved: row.inline }
                    : row
            ),
            'only the M3U document moves'
        );
        assertSameRows(playlistsWithoutPayload(sqlite), columnsBefore);
        assert.equal(reconcilePlaylistPayloadTable(sqlite, true), 'unchanged');
        assertSameRows(sqlite.pragma('foreign_key_check'), violations);
        assertSameRows(sqlite.pragma('integrity_check'), [
            { integrity_check: 'ok' },
        ]);
        moved = documents(sqlite);
    } finally {
        sqlite.close();
    }

    // The next start's migrations (payload-last rebuild included) keep it.
    await restart();
    const restarted = open();
    try {
        assertSameRows(documents(restarted), moved);
        assert.equal(
            reconcilePlaylistPayloadTable(restarted, true),
            'unchanged'
        );
    } finally {
        restarted.close();
    }
}
