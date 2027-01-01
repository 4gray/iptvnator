/**
 * Channel index for global search over M3U playlists (Electron). Derived
 * from the documents in `playlist_payloads`, which stay the source of
 * truth: a playlist without a ready index is searched in its document.
 *
 * `m3u_search_fts` holds one row per channel: the three searched fields,
 * folded the way the search scorer folds them, and the channel as search
 * returns it. A playlist's rows occupy one contiguous rowid range, kept in
 * `m3u_search_index` with the state of that range. Triggers mark the range
 * stale whenever the document is written or removed, by this release or by
 * one that does not know the index; the database worker rebuilds stale
 * ranges in the background.
 */
export const M3U_SEARCH_INDEX_STATE = {
    Ready: 0,
    Stale: 1,
    Building: 2,
} as const;

export const M3U_SEARCH_INDEX_TABLE_SQL = `CREATE TABLE IF NOT EXISTS m3u_search_index (
    playlist_id TEXT PRIMARY KEY,
    first_rowid INTEGER NOT NULL,
    last_rowid INTEGER NOT NULL,
    state INTEGER NOT NULL,
    hidden_groups TEXT
)`;

export const M3U_SEARCH_FTS_TABLE_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS m3u_search_fts USING fts5(
    name,
    tvg_name,
    group_title,
    channel UNINDEXED,
    tokenize='trigram'
)`;

const markStale = (row: 'NEW' | 'OLD') =>
    `UPDATE m3u_search_index SET state = ${M3U_SEARCH_INDEX_STATE.Stale} WHERE playlist_id = ${row}.playlist_id`;

export const M3U_SEARCH_INDEX_TRIGGERS_SQL: readonly string[] = [
    `CREATE TRIGGER IF NOT EXISTS m3u_search_index_stale_on_insert
     AFTER INSERT ON playlist_payloads
     BEGIN ${markStale('NEW')}; END`,
    `CREATE TRIGGER IF NOT EXISTS m3u_search_index_stale_on_update
     AFTER UPDATE OF payload ON playlist_payloads
     BEGIN ${markStale('NEW')}; END`,
    `CREATE TRIGGER IF NOT EXISTS m3u_search_index_stale_on_delete
     AFTER DELETE ON playlist_payloads
     BEGIN ${markStale('OLD')}; END`,
];
