import { on } from '@ngrx/store';
import { FavoritesActions } from '../actions';
import { playlistsAdapter } from '../playlists.state';
import { PlaylistState } from '../state';

export const favoritesReducers = [
    on(
        FavoritesActions.updateFavorites,
        FavoritesActions.setFavorites,
        FavoritesActions.hydrateFavorites,
        (state, action): PlaylistState => {
            const selectedId =
                action.type === FavoritesActions.hydrateFavorites.type
                    ? (action.playlistId ?? state.playlists.selectedId)
                    : state.playlists.selectedId;
            const playlist = state.playlists.entities[selectedId];
            if (!selectedId || !playlist) return state;

            const hydration =
                action.type === FavoritesActions.hydrateFavorites.type;
            if (
                !hydration &&
                state.favoritesReady &&
                !state.favoritesReady.includes(selectedId)
            )
                return state;
            let favorites: string[];
            if (action.type === FavoritesActions.updateFavorites.type) {
                const { channel } = action;
                const current = (playlist.favorites ?? []).filter(
                    (id): id is string => typeof id === 'string'
                );
                const others = current.filter(
                    (id) => id !== channel.url && id !== channel.id
                );
                favorites =
                    others.length < current.length
                        ? others
                        : [...others, channel.url];
            } else {
                favorites = action.channelIds;
            }
            return {
                ...state,
                ...(hydration &&
                state.favoritesReady &&
                !state.favoritesReady.includes(selectedId)
                    ? { favoritesReady: [...state.favoritesReady, selectedId] }
                    : {}),
                playlists: playlistsAdapter.updateOne(
                    { id: selectedId, changes: { favorites } },
                    state.playlists
                ),
            };
        }
    ),
];
