import { Injectable, InjectionToken } from '@angular/core';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { DEFAULT_PERSONAL_SCOPE } from '@iptvnator/shared/interfaces/profiles';
import {
    activePersonalScope,
    refuseProfileState,
} from './lib/profiles/active-scope';

export type ChangedFavoriteChannel = {
    readonly playlistId: string;
} & (
    | { readonly sourceType: 'm3u'; readonly streamUrl: string }
    | {
          readonly sourceType: 'xtream';
          readonly xtreamId: number;
          readonly contentType?: 'live';
      }
    | {
          readonly sourceType: 'stalker';
          readonly stalkerId: string | number;
          readonly radio?: 'true';
      }
);

/**
 * A favorite movie or series was added or removed through a provider store
 * (for example from its detail page). The Stalker id and kind follow
 * `stalkerFavoriteReference`.
 */
export type ChangedFavoriteTitle = {
    readonly playlistId: string;
    readonly contentType: 'movie' | 'series';
} & (
    | { readonly sourceType: 'xtream'; readonly xtreamId: number }
    | {
          readonly sourceType: 'stalker';
          readonly stalkerId: string;
          /** How the portal serves a series; one id can hold several modes. */
          readonly stalkerMode?: 'regular' | 'embedded' | 'lazy';
      }
);

/**
 * One bus for favorite channels and titles, so provider stores that already
 * report channels need no second service. Titles carry a movie or series
 * `contentType` (`isChangedFavoriteTitle` in the collection data-access).
 */
@Injectable({ providedIn: 'root' })
export class FavoriteChannelMembershipEvents {
    private readonly changes = new Subject<
        ChangedFavoriteChannel | ChangedFavoriteTitle
    >();
    readonly changed$ = this.changes.asObservable();

    notify(change: ChangedFavoriteChannel | ChangedFavoriteTitle): void {
        this.changes.next(change);
    }
}

/**
 * A refresh moved household M3U favorites to the new addresses of their
 * channels. App composition forwards the moves to the stores that key a
 * favorite by its address; the default does nothing.
 */
export type M3uFavoriteAddressMoves = (
    playlistId: string,
    moves: readonly { from: string; to: string }[]
) => Promise<void>;
export const M3U_FAVORITE_ADDRESS_MOVES =
    new InjectionToken<M3uFavoriteAddressMoves>('M3U favorite address moves', {
        providedIn: 'root',
        factory: () => async () => undefined,
    });

/** App composition supplies the optional domain; ordinary source/legacy writes never enqueue. */
export interface FavoritesPlaylistBridge {
    active(): boolean;
    project<T extends Playlist>(playlist: T): Promise<T>;
    mutate(
        playlist: Playlist,
        transform: (
            current: NonNullable<Playlist['favorites']>
        ) => NonNullable<Playlist['favorites']>,
        persistLocal?: (
            favorites: NonNullable<Playlist['favorites']>
        ) => Promise<void>
    ): Promise<Playlist | null>;
}
export const FAVORITES_PLAYLIST_BRIDGE =
    new InjectionToken<FavoritesPlaylistBridge>('Favorites', {
        providedIn: 'root',
        factory: () => ({
            active: () => false,
            project: async (playlist) => playlist,
            mutate: async () => null,
        }),
    });

/** Explicit actions only. Keep this small bridge available for a first offline write. */
export async function mutateFavoritePlaylist(
    playlist: Playlist,
    transform: (
        current: NonNullable<Playlist['favorites']>
    ) => NonNullable<Playlist['favorites']>,
    bridge: FavoritesPlaylistBridge,
    persist: (playlist: Playlist) => Promise<Playlist>
): Promise<Playlist> {
    if (!playlist) throw new Error('Favorite source unavailable');
    // The playlist document is the household's: a profile never writes through it.
    const household = activePersonalScope() === DEFAULT_PERSONAL_SCOPE;
    const mutated = await bridge.mutate(
        playlist,
        transform,
        async (favorites) => {
            if (!household) throw refuseProfileState();
            await persist({ ...playlist, favorites });
        }
    );
    if (mutated) return mutated;
    if (!household) throw refuseProfileState();
    return persist({
        ...playlist,
        favorites: transform(playlist.favorites ?? []),
    });
}
