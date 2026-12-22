import { sql } from 'drizzle-orm';
import {
    STALKER_CATALOG_TYPES,
    type StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * One title of the local copy of a Stalker catalog, by the id the portal
 * gave it. A portal has no reliable "get by id" of its own, so this is what
 * lets a detail page be opened from an address.
 *
 * Unlike a search, a single row is as true in a copy that is still being
 * filled as in a finished one, so no finished pass is asked for.
 *
 * `null`: the copy does not hold this title.
 */
export async function getStalkerCatalogItem(
    db: AppDatabase,
    playlistId: string,
    type: StalkerCatalogType,
    providerId: string
): Promise<unknown> {
    if (
        typeof playlistId !== 'string' ||
        playlistId === '' ||
        !STALKER_CATALOG_TYPES.includes(type) ||
        typeof providerId !== 'string' ||
        providerId === ''
    ) {
        return null;
    }
    const [row] = (await db.all(sql`
        SELECT payload FROM stalker_catalog_items
        WHERE playlist_id = ${playlistId}
            AND type = ${type}
            AND provider_id = ${providerId}
    `)) as Array<{ payload: string }>;
    if (!row) {
        return null;
    }
    try {
        const item: unknown = JSON.parse(row.payload);
        return item && typeof item === 'object' ? item : null;
    } catch {
        return null;
    }
}
