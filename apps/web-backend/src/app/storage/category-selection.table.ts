/** Server-only visibility preferences, not channel deletion or parental policy. */
export const CATEGORY_SELECTION_TABLE_SQL = `CREATE TABLE IF NOT EXISTS category_selection_preferences (
    instance_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    source_incarnation TEXT NOT NULL,
    provider TEXT NOT NULL,
    section TEXT NOT NULL,
    scope TEXT NOT NULL,
    revision INTEGER NOT NULL,
    default_enabled INTEGER,
    choices TEXT NOT NULL,
    PRIMARY KEY (instance_id, source_id, provider, section, scope)
);
CREATE TRIGGER IF NOT EXISTS category_selection_source_deleted AFTER DELETE ON playlists
    BEGIN DELETE FROM category_selection_preferences WHERE source_id = OLD.id; END;
`;
