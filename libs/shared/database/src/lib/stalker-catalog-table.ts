/**
 * Local copy of a Stalker portal's movie and series catalog (Electron,
 * opt-in). The portal stays the source of truth for browsing and playback;
 * the copy exists so search, sorting and library features can work on the
 * whole catalog instead of the page the portal last served.
 *
 * `stalker_catalog_items` holds one row per title with the portal's own row
 * as JSON. `stalker_catalog_state` holds the crawl position per content
 * type: a crawl is slow on purpose, so it must survive a restart and resume
 * at `next_page`. A source with no state rows has no local copy.
 *
 * `run` numbers a full pass. Rows a finished pass did not see carry an older
 * number and are the titles the portal has removed.
 */
export const STALKER_CATALOG_ITEMS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS stalker_catalog_items (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('vod', 'series')),
    provider_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    category_id TEXT,
    added TEXT,
    run INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (playlist_id, type, provider_id)
) WITHOUT ROWID`;

export const STALKER_CATALOG_STATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS stalker_catalog_state (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('vod', 'series')),
    status TEXT NOT NULL,
    run INTEGER NOT NULL DEFAULT 1,
    next_page INTEGER NOT NULL DEFAULT 1,
    total INTEGER,
    completed_at TEXT,
    updated_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (playlist_id, type)
) WITHOUT ROWID`;
