import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';

/**
 * A database from before `content.catalog_added` keeps its legacy `added`
 * value and reads NULL until the next catalog refresh. The first startup
 * then simulates an undated refresh (zero) that a second startup must keep.
 */
export function assertCatalogDateUpgrade(
    sqlite: Database.Database,
    preCatalogDate: boolean,
    startup: number
): void {
    // Copied: under Jest the native row can carry another realm's
    // Object.prototype, which strict deepEqual rejects.
    assert.deepEqual(
        {
            ...(sqlite
                .prepare(
                    'SELECT added, catalog_added FROM content WHERE id = 1'
                )
                .get() as object),
        },
        {
            added: '1700000000',
            catalog_added: preCatalogDate && startup > 0 ? 0 : null,
        }
    );
    if (preCatalogDate && startup === 0) {
        sqlite
            .prepare('UPDATE content SET catalog_added = 0 WHERE id = 1')
            .run();
    }
}
