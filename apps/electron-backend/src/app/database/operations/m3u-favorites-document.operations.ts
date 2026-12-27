import type {
    Channel,
    M3uFavoritesDocument,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { getAppPlaylist } from './playlist.operations';

/**
 * The favorites of a playlist with only the channels they can stand for (see
 * `M3uFavoritesDocument`). `null` when there is no such playlist or its
 * channels are not a list: the caller then reads the whole playlist.
 */
export async function getM3uFavoritesDocument(
    db: AppDatabase,
    playlistId: string
): Promise<M3uFavoritesDocument | null> {
    const stored = (await getAppPlaylist(db, playlistId)) as
        | (Omit<M3uFavoritesDocument, 'playlist'> & {
              playlist?: { items?: Channel[] };
          })
        | null;
    const items = stored?.playlist?.items;
    if (!stored || !Array.isArray(items)) {
        return null;
    }

    const wanted = new Set(
        stored.favorites.map((favorite) => String(favorite).trim())
    );
    return {
        favorites: stored.favorites,
        updateDate: stored.updateDate,
        playlist: {
            items: items.filter(
                ({ id, url }) =>
                    wanted.has(String(id ?? '').trim()) ||
                    wanted.has(String(url ?? '').trim())
            ),
        },
    };
}
