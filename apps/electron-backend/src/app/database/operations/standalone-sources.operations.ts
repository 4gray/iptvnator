import type BetterSqlite3 from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import { parseAppPlaylist } from '@iptvnator/shared/database/app-playlist';
import type { Playlist as PlaylistRow } from '@iptvnator/shared/database/schema';

/**
 * Explicit read of the retained original profile; never changes/migrates it.
 * Use the worker's resolved constructor: an eager native import here runs
 * before the packaged worker registers its app.asar.unpacked search paths.
 */
export function readStandaloneSources(Database: typeof BetterSqlite3) {
    const filename = join(getIptvnatorDataRoot(), 'databases', 'iptvnator.db');
    if (!existsSync(filename)) return [];
    const sqlite = new Database(filename, {
        readonly: true,
        fileMustExist: true,
    });
    try {
        const tables = new Set(
            (
                sqlite
                    .prepare(
                        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('playlists', 'playlist_payloads')"
                    )
                    .all() as { name: string }[]
            ).map(({ name }) => name)
        );
        if (!tables.has('playlists')) return [];
        // An M3U document is in `playlist_payloads` once the desktop app has
        // moved it; profiles of older releases have no such table.
        const query = tables.has('playlist_payloads')
            ? `SELECT playlists.*, moved.payload AS moved_payload
               FROM playlists LEFT JOIN playlist_payloads AS moved
                 ON moved.playlist_id = playlists.id`
            : 'SELECT * FROM playlists';
        return (sqlite.prepare(query).all() as Record<string, unknown>[]).map(
            ({ moved_payload: moved, ...row }) =>
                parseAppPlaylist(
                    Object.fromEntries(
                        Object.entries({
                            ...row,
                            payload: row['payload'] ?? moved,
                        }).map(([key, value]) => [
                            key.replace(/_([a-z])/g, (_match, letter: string) =>
                                letter.toUpperCase()
                            ),
                            value,
                        ])
                    ) as PlaylistRow
                )
        );
    } finally {
        sqlite.close();
    }
}
