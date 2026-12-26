import { Channel } from './channel.interface';
import type { Playlist } from './playlist.interface';

export interface M3uFavoriteChannel {
    favoriteId: string;
    favoriteIndex: number;
    channel: Channel;
}

/**
 * An M3U playlist cut down to its favorites: `playlist.items` holds only the
 * channels whose id or URL is in `favorites`, in document order, every entry
 * of a URL that is listed more than once included. Resolving the favorites
 * against it gives what the whole playlist would. Never save it.
 */
export interface M3uFavoritesDocument {
    favorites: NonNullable<Playlist['favorites']>;
    /** `updateDate` of the stored playlist the channels belong to. */
    updateDate?: number;
    playlist: { items: Channel[] };
}
