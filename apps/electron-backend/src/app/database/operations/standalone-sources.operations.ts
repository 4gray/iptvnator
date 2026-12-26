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
export function queryStandaloneSources(
    Database: typeof BetterSqlite3,
    payload: unknown
) {
    return (payload as { countOnly?: boolean })?.countOnly
        ? countStandaloneSources(Database)
        : readStandaloneSources(Database);
}

export function countStandaloneSources(Database: typeof BetterSqlite3): number {
    return withStandaloneDatabase(Database, 0, (sqlite) => {
        if (
            !sqlite
                .prepare(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='playlists'"
                )
                .get()
        )
            return 0;
        return sqlite
            .prepare('SELECT COUNT(*) FROM playlists')
            .pluck()
            .get() as number;
    });
}

function withStandaloneDatabase<T>(
    Database: typeof BetterSqlite3,
    empty: T,
    read: (db: BetterSqlite3.Database) => T
): T {
    const filename = join(getIptvnatorDataRoot(), 'databases', 'iptvnator.db');
    if (!existsSync(filename)) return empty;
    const sqlite = new Database(filename, {
        readonly: true,
        fileMustExist: true,
    });
    try {
        return read(sqlite);
    } finally {
        sqlite.close();
    }
}

export function readStandaloneSources(Database: typeof BetterSqlite3) {
    return withStandaloneDatabase(Database, [], (sqlite) => {
        const tables = new Set(
            (
                sqlite
                    .prepare(
                        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('playlists', 'playlist_payloads', 'playlist_document_meta')"
                    )
                    .all() as { name: string }[]
            ).map(({ name }) => name)
        );
        if (!tables.has('playlists')) return [];
        // An M3U document is in `playlist_payloads` once the desktop app has
        // moved it; profiles of older releases have no such table.
        // `playlist_document_meta` supersedes the document's fields except
        // its channels; profiles of older releases have neither table.
        const query = `SELECT playlists.*, ${
            tables.has('playlist_payloads') ? 'moved.payload' : 'NULL'
        } AS moved_payload, ${
            tables.has('playlist_document_meta') ? 'fields.meta' : 'NULL'
        } AS document_meta FROM playlists${
            tables.has('playlist_payloads')
                ? ' LEFT JOIN playlist_payloads AS moved ON moved.playlist_id = playlists.id'
                : ''
        }${
            tables.has('playlist_document_meta')
                ? ' LEFT JOIN playlist_document_meta AS fields ON fields.playlist_id = playlists.id'
                : ''
        }`;
        return (sqlite.prepare(query).all() as Record<string, unknown>[]).map(
            ({ moved_payload: moved, document_meta: meta, ...row }) =>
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
                    ) as PlaylistRow,
                    // A document in the row is newer than the saved fields.
                    typeof meta === 'string' && row['payload'] == null
                        ? meta
                        : null
                )
        );
    });
}
