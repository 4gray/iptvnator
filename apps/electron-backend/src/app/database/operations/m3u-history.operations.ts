import { eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { parseJsonValue } from '@iptvnator/shared/database/app-playlist';
import {
    assertM3uRecentlyViewedItem,
    touchM3uRecentlyViewed,
    type M3uHistoryState,
    type PlaylistRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * Records a watched M3U channel. One synchronous transaction that reads and
 * writes the `recently_viewed` column only: neither the read nor the answer
 * includes the parsed catalog, which a channel change used to load, clone
 * and write back whole.
 */
export function touchM3uHistory(
    db: AppDatabase,
    playlistId: string,
    item: unknown,
    nowIso = new Date().toISOString()
): M3uHistoryState {
    if (typeof playlistId !== 'string' || !playlistId)
        throw new Error('Invalid M3U source');
    assertM3uRecentlyViewedItem(item);
    // Reserve the writer before reading. A concurrent EPG handoff can
    // otherwise invalidate this WAL snapshot before the UPDATE.
    return db.transaction(
        (tx) => {
            const row = tx
                .select({
                    type: schema.playlists.type,
                    recentlyViewed: schema.playlists.recentlyViewed,
                })
                .from(schema.playlists)
                .where(eq(schema.playlists.id, playlistId))
                .get();
            if (!row) throw new Error('M3U source no longer exists');
            if (!['m3u-file', 'm3u-text', 'm3u-url'].includes(row.type))
                throw new Error('Source is not M3U');
            const current =
                parseJsonValue<unknown>(row.recentlyViewed, []) ?? [];
            if (!Array.isArray(current))
                throw new Error('Invalid M3U history state');
            const recentlyViewed = touchM3uRecentlyViewed(
                current as PlaylistRecentlyViewedItem[],
                item,
                nowIso
            );
            tx.update(schema.playlists)
                .set({ recentlyViewed: JSON.stringify(recentlyViewed) })
                .where(eq(schema.playlists.id, playlistId))
                .run();
            return { _id: playlistId, recentlyViewed };
        },
        { behavior: 'immediate' }
    );
}
