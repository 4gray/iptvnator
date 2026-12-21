import type Database from 'better-sqlite3';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('DB');

/**
 * An M3U playlist's document (its channels, up to tens of MB) lives here on
 * the desktop app instead of in `playlists.payload`. SQLite stores a row as
 * one record and rewrites all of it, overflow pages included, when any
 * column changes, so with the document in the row a favorite or history
 * write cost as much as rewriting the whole playlist (about 115 ms for
 * 100,000 channels). Xtream and Stalker documents are small, are read and
 * changed in place with `json_*` SQL, and stay in the column; so does every
 * document on the self-hosted server, which never calls
 * `reconcilePlaylistPayloadTable`.
 */
export const PLAYLIST_PAYLOADS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS playlist_payloads (
      playlist_id TEXT PRIMARY KEY REFERENCES playlists (id) ON DELETE CASCADE,
      payload TEXT NOT NULL
  )`;

/**
 * Query-builder view of the table. Not part of `schema.ts`: the foreign key
 * is declared by the DDL above, and nothing reads it relationally.
 */
export const playlistPayloads = sqliteTable('playlist_payloads', {
    playlistId: text('playlist_id').primaryKey(),
    payload: text('payload').notNull(),
});

export const EXTERNAL_PAYLOAD_PLAYLIST_TYPES = [
    'm3u-file',
    'm3u-text',
    'm3u-url',
] as const;

const M3U_TYPES_SQL = EXTERNAL_PAYLOAD_PLAYLIST_TYPES.map(
    (type) => `'${type}'`
).join(', ');
const INLINE_M3U_PAYLOAD = `type IN (${M3U_TYPES_SQL}) AND payload IS NOT NULL`;

/** `IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE=1` keeps documents in the row. */
export function isPlaylistPayloadTableEnabled(
    env: Record<string, string | undefined> = process.env
): boolean {
    return env['IPTVNATOR_DISABLE_PLAYLIST_PAYLOAD_TABLE'] !== '1';
}

export function storesPayloadExternally(
    type: string | null | undefined,
    enabled = isPlaylistPayloadTableEnabled()
): boolean {
    return (
        enabled &&
        (EXTERNAL_PAYLOAD_PLAYLIST_TYPES as readonly string[]).includes(
            type ?? ''
        )
    );
}

export type PlaylistPayloadReconcileOutcome = 'moved' | 'unchanged' | 'failed';

/**
 * Brings both stores to the state the readers and writers expect; safe on
 * every start. A document found in an M3U row's column was written by a
 * release that predates the table (or with the kill switch set) after any
 * copy in the table, so it replaces that copy and the column is cleared.
 * With the kill switch set nothing moves; a copy in the table that a
 * column document has superseded is dropped. One transaction: a failure
 * (another writer holding the lock) leaves both stores as they were for
 * the next start, and readers accept either location in the meantime,
 * the column first.
 */
export function reconcilePlaylistPayloadTable(
    sqliteDb: Database.Database,
    enabled = isPlaylistPayloadTableEnabled()
): PlaylistPayloadReconcileOutcome {
    try {
        const pending = sqliteDb
            .prepare(
                enabled
                    ? `SELECT 1 FROM playlists WHERE ${INLINE_M3U_PAYLOAD} LIMIT 1`
                    : `SELECT 1 FROM playlist_payloads AS stored
                       JOIN playlists ON playlists.id = stored.playlist_id
                       WHERE playlists.payload IS NOT NULL LIMIT 1`
            )
            .get();
        if (!pending) {
            return 'unchanged';
        }
        sqliteDb.transaction(() => {
            // Fields saved without the channels (`playlist_document_meta`)
            // describe the copy in the table; a document in the column is
            // newer than they are.
            if (
                sqliteDb
                    .prepare(
                        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'playlist_document_meta'"
                    )
                    .get()
            ) {
                sqliteDb
                    .prepare(
                        `DELETE FROM playlist_document_meta WHERE playlist_id IN
                         (SELECT id FROM playlists WHERE payload IS NOT NULL)`
                    )
                    .run();
            }
            if (!enabled) {
                sqliteDb
                    .prepare(
                        `DELETE FROM playlist_payloads WHERE playlist_id IN
                         (SELECT id FROM playlists WHERE payload IS NOT NULL)`
                    )
                    .run();
                return;
            }
            sqliteDb
                .prepare(
                    `INSERT INTO playlist_payloads (playlist_id, payload)
                     SELECT id, payload FROM playlists WHERE ${INLINE_M3U_PAYLOAD}
                     ON CONFLICT (playlist_id)
                     DO UPDATE SET payload = excluded.payload`
                )
                .run();
            sqliteDb
                .prepare(
                    `UPDATE playlists SET payload = NULL WHERE ${INLINE_M3U_PAYLOAD}`
                )
                .run();
        })();
        logger.info('Reconciled M3U playlist documents');
        return 'moved';
    } catch (error) {
        // The message only: it names no path, statement or bound value.
        const message = (error as { message?: unknown } | null)?.message;
        logger.warn(
            'playlist document reconcile failed:',
            typeof message === 'string' ? message : 'unknown error'
        );
        return 'failed';
    }
}
