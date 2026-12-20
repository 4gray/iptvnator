import { eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { parseJsonValue } from '@iptvnator/shared/database/app-playlist';
import {
    applyM3uFavoriteMutation,
    assertM3uFavoriteMutation,
    type M3uFavoriteState,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/** One synchronous transaction. Neither read nor response includes the payload. */
export function mutateM3uFavorites(
    db: AppDatabase,
    playlistId: string,
    mutation: unknown
): M3uFavoriteState {
    if (typeof playlistId !== 'string' || !playlistId)
        throw new Error('Invalid M3U source');
    assertM3uFavoriteMutation(mutation);
    // Reserve the writer before reading. A concurrent EPG handoff can
    // otherwise invalidate this WAL snapshot before the UPDATE.
    return db.transaction(
        (tx) => {
            const row = tx
                .select({
                    type: schema.playlists.type,
                    favorites: schema.playlists.favorites,
                })
                .from(schema.playlists)
                .where(eq(schema.playlists.id, playlistId))
                .get();
            if (!row) throw new Error('M3U source no longer exists');
            if (!['m3u-file', 'm3u-text', 'm3u-url'].includes(row.type))
                throw new Error('Source is not M3U');
            const current = parseJsonValue<unknown>(row.favorites, []) ?? [];
            if (!Array.isArray(current))
                throw new Error('Invalid M3U favorite state');
            const favorites = applyM3uFavoriteMutation(current, mutation);
            if (JSON.stringify(favorites) !== row.favorites) {
                tx.update(schema.playlists)
                    .set({ favorites: JSON.stringify(favorites) })
                    .where(eq(schema.playlists.id, playlistId))
                    .run();
            }
            return { _id: playlistId, favorites };
        },
        { behavior: 'immediate' }
    );
}
