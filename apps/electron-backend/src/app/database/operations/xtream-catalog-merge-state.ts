import { eq, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { XtreamContentType } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * A refresh that keeps the saved rows arms one marker per content type when
 * it invalidates the catalog. The next category and content save of that
 * type then merges into the kept rows instead of returning early because
 * rows exist, which is what every other caller of those saves relies on.
 * The content save consumes the marker; clearing or deleting the type's
 * cache drops it.
 */
const ARMED = 'armed';

function mergeKey(playlistId: string, type: XtreamContentType): string {
    return `xtream-catalog-merge:${playlistId}:${type}`;
}

export function armXtreamCatalogMerge(
    db: Pick<AppDatabase, 'insert'>,
    playlistId: string,
    types: readonly XtreamContentType[]
): void {
    const updatedAt = new Date().toISOString();
    for (const type of types) {
        const record = {
            key: mergeKey(playlistId, type),
            value: ARMED,
            updatedAt,
        };
        db.insert(schema.appState)
            .values(record)
            .onConflictDoUpdate({ target: schema.appState.key, set: record })
            .run();
    }
}

export function disarmXtreamCatalogMerge(
    db: Pick<AppDatabase, 'delete'>,
    playlistId: string,
    types: readonly XtreamContentType[]
): void {
    if (types.length === 0) return;
    db.delete(schema.appState)
        .where(
            inArray(
                schema.appState.key,
                types.map((type) => mergeKey(playlistId, type))
            )
        )
        .run();
}

export function isXtreamCatalogMergeArmed(
    db: Pick<AppDatabase, 'select'>,
    playlistId: string,
    type: XtreamContentType
): boolean {
    const row = db
        .select({ value: schema.appState.value })
        .from(schema.appState)
        .where(eq(schema.appState.key, mergeKey(playlistId, type)))
        .get();
    return row?.value === ARMED;
}
