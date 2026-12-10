import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';

/**
 * The unused programme index and its triggers are gone, and programme
 * writes no longer depend on them (a trigger left without its table fails
 * every insert, update and delete).
 */
export function assertEpgProgrammeFtsRemoved(sqlite: Database.Database): void {
    assert.deepEqual(
        sqlite
            .prepare(
                `SELECT name FROM sqlite_master
                 WHERE name LIKE 'epg_programs_fts%'
                    OR (type = 'trigger' AND tbl_name = 'epg_programs')`
            )
            .all(),
        []
    );
    sqlite.exec(`SAVEPOINT programme_writes;
        INSERT INTO epg_programs (channel_id, start, stop, title)
        VALUES ('saved-guide', '2026-06-22T00:00:00Z', '2026-06-22T01:00:00Z', 'Probe');
        UPDATE epg_programs SET description = 'Probe' WHERE title = 'Probe';
        DELETE FROM epg_programs WHERE title = 'Probe';
        ROLLBACK TO programme_writes;
        RELEASE programme_writes;`);
}
