import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';

/**
 * Every upgraded and fresh schema ends with a `content.provider_order` that
 * no existing row has a value for, and with a title index update trigger
 * that names the indexed columns: a position write changes its own row and
 * nothing in the index, while a renamed title is still found. Both writes
 * are rolled back, so a snapshot comparison and a second startup see the
 * rows the upgrade left.
 */
export function assertContentOrderUpgrade(sqlite: Database.Database): void {
    const placed = sqlite
        .prepare(
            'SELECT count(*) AS rows FROM content WHERE provider_order IS NOT NULL'
        )
        .get() as { rows: number };
    assert.equal(placed.rows, 0);
    const trigger = sqlite
        .prepare(
            "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'content_title_fts_au'"
        )
        .get() as { sql: string } | undefined;
    assert.match(trigger?.sql ?? '', /AFTER UPDATE OF id, title ON content/);

    const row = sqlite.prepare('SELECT id FROM content LIMIT 1').get() as
        { id: number } | undefined;
    if (!row) return;
    const totalChanges = () =>
        (sqlite.prepare('SELECT total_changes() AS n').get() as { n: number })
            .n;
    sqlite.exec('BEGIN');
    try {
        const before = totalChanges();
        sqlite
            .prepare('UPDATE content SET provider_order = 3 WHERE id = ?')
            .run(row.id);
        assert.equal(totalChanges() - before, 1);
        sqlite
            .prepare(
                "UPDATE content SET title = 'Renamed synthetic title' WHERE id = ?"
            )
            .run(row.id);
        const found = sqlite
            .prepare(
                "SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH 'Renamed'"
            )
            .all() as { rowid: number }[];
        assert.deepEqual(
            found.map(({ rowid }) => rowid),
            [row.id]
        );
    } finally {
        sqlite.exec('ROLLBACK');
    }
}
