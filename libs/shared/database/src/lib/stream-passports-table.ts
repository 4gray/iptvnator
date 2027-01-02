/**
 * Stream passports: what a stream delivered the last time it played and how
 * its recent starts went, per source and item. One row serves a live
 * channel, a movie or an episode, told apart by `content_type`.
 *
 * The facts are nullable columns, so a query can filter and sort by them.
 * `starts` is a JSON array of the latest attempts, newest last.
 */
export const STREAM_PASSPORTS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS stream_passports (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      content_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      fps REAL,
      video_codec TEXT,
      audio_codec TEXT,
      audio_languages TEXT,
      bitrate_bps INTEGER,
      sampled_at INTEGER,
      starts TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (playlist_id, content_type, item_id)
  ) WITHOUT ROWID`;
