import type Database from 'better-sqlite3';
import type {
    CategorySelectionAddress,
    CategorySelectionChoice,
} from '@iptvnator/shared/interfaces/category-selection';
import { CATEGORY_SELECTION_TABLE_SQL } from './category-selection.table';

export interface StoredCategorySelection {
    revision: number;
    defaultEnabled: boolean | null;
    choices: readonly CategorySelectionChoice[];
}

/** The current incarnation is part of every read. Old choices cannot reappear
 * after a source is repointed, even if its previous provider URL returns. */
export class CategorySelectionRepository {
    constructor(private readonly sqlite: Database.Database) {
        sqlite.exec(CATEGORY_SELECTION_TABLE_SQL);
    }

    read(address: CategorySelectionAddress): StoredCategorySelection | null {
        const row = this.sqlite
            .prepare(
                `
            SELECT revision, default_enabled, choices FROM category_selection_preferences
            WHERE instance_id = ? AND source_id = ? AND source_incarnation = ?
                AND provider = ? AND section = ? AND scope = ?
        `
            )
            .get(...identity(address)) as
            | {
                  revision: number;
                  default_enabled: number | null;
                  choices: string;
              }
            | undefined;
        return row
            ? {
                  revision: row.revision,
                  defaultEnabled:
                      row.default_enabled === null
                          ? null
                          : row.default_enabled === 1,
                  choices: JSON.parse(row.choices) as CategorySelectionChoice[],
              }
            : null;
    }

    write(
        address: CategorySelectionAddress,
        value: StoredCategorySelection
    ): void {
        this.sqlite
            .prepare(
                `
            INSERT INTO category_selection_preferences
                (instance_id, source_id, source_incarnation, provider, section, scope, revision, default_enabled, choices)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(instance_id, source_id, provider, section, scope) DO UPDATE SET
                source_incarnation=excluded.source_incarnation, revision=excluded.revision,
                default_enabled=excluded.default_enabled, choices=excluded.choices
        `
            )
            .run(
                ...identity(address),
                value.revision,
                value.defaultEnabled === null
                    ? null
                    : Number(value.defaultEnabled),
                JSON.stringify(value.choices)
            );
    }
}

function identity(address: CategorySelectionAddress) {
    return [
        address.instanceId,
        address.sourceId,
        address.sourceIncarnation,
        address.provider,
        address.section,
        address.scope,
    ];
}
