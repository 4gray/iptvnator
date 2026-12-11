import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import * as currentSchema from '../schema';

export function verifyCurrentSchema(sqlite: Database.Database): void {
    for (const table of Object.values(currentSchema)) {
        const { name, columns, indexes } = getTableConfig(table);
        const actualColumns = sqlite.pragma(`table_info(${name})`) as {
            name: string;
            type: string;
        }[];
        assert(actualColumns.length > 0, `Missing current table: ${name}`);
        for (const column of columns) {
            const actual = actualColumns.find((item) => item.name === column.name);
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
            const actual = actualIndexes.find((item) => item.name === config.name);
            assert(actual, `Missing current index: ${config.name}`);
            assert.equal(actual.unique, Number(config.unique), config.name);
        }
    }
    const dashboardIndex = sqlite
        .prepare(
            "SELECT sql FROM sqlite_schema WHERE name = 'idx_content_type_added_epoch'"
        )
        .get() as { sql: string } | undefined;
    assert(dashboardIndex, 'Missing current Recently Added index');
    assert.match(
        dashboardIndex.sql,
        /ON content\(type, CAST\(added AS INTEGER\)\)/
    );
}
