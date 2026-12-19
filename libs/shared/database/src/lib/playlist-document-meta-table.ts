import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * An M3U playlist's document without its channels (`playlist.items`), as
 * of the last settings, favorites or history change made through
 * `DB_SAVE_M3U_DOCUMENT_META`.
 *
 * The whole document is in `playlist_payloads` and is tens of MB for a
 * large playlist. Changing one field of it used to mean reading it into the
 * renderer and writing all of it back. A row here supersedes every field
 * of the stored document except the channels, so such a change writes a
 * few hundred bytes. A whole-document write (import, refresh, restore)
 * deletes the row: the document it stores is current again.
 */
export const PLAYLIST_DOCUMENT_META_TABLE_SQL = `CREATE TABLE IF NOT EXISTS playlist_document_meta (
      playlist_id TEXT PRIMARY KEY REFERENCES playlists (id) ON DELETE CASCADE,
      meta TEXT NOT NULL
  )`;

/**
 * Any write of the document drops the fields saved before it. Triggers
 * rather than code in each writer: a release that knows `playlist_payloads`
 * but not this table also writes documents, and after such a write its
 * document is the newer one.
 */
export const PLAYLIST_DOCUMENT_META_TRIGGERS_SQL = [
    `CREATE TRIGGER IF NOT EXISTS playlist_document_meta_reset_on_insert
      AFTER INSERT ON playlist_payloads
      BEGIN
          DELETE FROM playlist_document_meta WHERE playlist_id = NEW.playlist_id;
      END`,
    `CREATE TRIGGER IF NOT EXISTS playlist_document_meta_reset_on_update
      AFTER UPDATE OF payload ON playlist_payloads
      BEGIN
          DELETE FROM playlist_document_meta WHERE playlist_id = NEW.playlist_id;
      END`,
] as const;

/** Query-builder view; the foreign key is declared by the DDL above. */
export const playlistDocumentMeta = sqliteTable('playlist_document_meta', {
    playlistId: text('playlist_id').primaryKey(),
    meta: text('meta').notNull(),
});

type Document = Record<string, unknown>;

function asDocument(value: unknown): Document | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Document)
        : null;
}

/** The document with `playlist.items` left out. */
export function withoutPlaylistItems(document: Document): Document {
    const playlist = asDocument(document['playlist']);
    if (!playlist || !('items' in playlist)) {
        return document;
    }
    const { items: _items, ...rest } = playlist;
    return { ...document, playlist: rest };
}

/**
 * The effective document: every field from `meta`, the channels from the
 * stored document.
 */
export function mergeDocumentMeta(stored: Document, meta: unknown): Document {
    const fields = asDocument(meta);
    if (!fields) {
        return stored;
    }
    const storedPlaylist = asDocument(stored['playlist']);
    const metaPlaylist = asDocument(fields['playlist']);
    if (!storedPlaylist && !metaPlaylist) {
        return fields;
    }
    const merged: Document = { ...storedPlaylist, ...metaPlaylist };
    if (storedPlaylist && 'items' in storedPlaylist) {
        merged['items'] = storedPlaylist['items'];
    } else {
        delete merged['items'];
    }
    return { ...fields, playlist: merged };
}
