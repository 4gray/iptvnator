import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import * as currentSchema from '../schema';
import { assertContentOrderUpgrade } from './content-order-upgrade-assertions';

export function verifyCurrentSchema(
    sqlite: Database.Database,
    historical: boolean,
    startup: number
): void {
    for (const table of Object.values(currentSchema)) {
        const { name, columns, indexes } = getTableConfig(table);
        const actualColumns = sqlite.pragma(`table_info(${name})`) as {
            name: string;
            type: string;
        }[];
        assert(actualColumns.length > 0, `Missing current table: ${name}`);
        for (const column of columns) {
            const actual = actualColumns.find(
                (item) => item.name === column.name
            );
            assert(actual, `Missing current column: ${name}.${column.name}`);
            assert.equal(
                actual.type.toLowerCase(),
                column.getSQLType().toLowerCase()
            );
        }
        const actualIndexes = sqlite.pragma(`index_list(${name})`) as {
            name: string;
            unique: number;
        }[];
        for (const { config } of indexes) {
            const actual = actualIndexes.find(
                (item) => item.name === config.name
            );
            assert(actual, `Missing current index: ${config.name}`);
            assert.equal(actual.unique, Number(config.unique), config.name);
        }
    }
    // Triggers are schema too, but a Drizzle table config cannot name them.
    assertContentOrderUpgrade(sqlite);
    if (historical) assertRawCategoryUpgrade(sqlite, startup);
}

// A numeric ID in a historical cache cannot establish the provider's original
// spelling. Simulate a later catalog refresh and verify a restart preserves it.
function assertRawCategoryUpgrade(sqlite: Database.Database, startup: number) {
    const expected = startup === 0 ? null : '0042';
    const row = sqlite
        .prepare(
            `SELECT cat.raw_category_id AS category, c.raw_category_id AS content
         FROM categories cat JOIN content c ON c.category_id = cat.id
         WHERE cat.id = 1 AND c.id = 1`
        )
        .get() as object;
    assert.deepEqual({ ...row }, { category: expected, content: expected });
    if (startup === 0) {
        sqlite
            .prepare(
                "UPDATE categories SET raw_category_id = '0042' WHERE id = 1"
            )
            .run();
        sqlite
            .prepare("UPDATE content SET raw_category_id = '0042' WHERE id = 1")
            .run();
    }
}
