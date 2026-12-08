import { createReducer } from '@ngrx/store';
import type { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { FavoritesActions, PlaylistActions } from '../actions';
import { playlistsAdapter } from '../playlists.state';
import { selectFavoritesReady } from '../selectors';
import { initialState } from '../state';
import { favoritesReducers } from './favorites.reducers';
import { playlistReducers } from './playlist.reducers';

const reducer = createReducer(
    initialState,
    ...playlistReducers,
    ...favoritesReducers
);
const channel = {
    id: 'synthetic-live',
    url: 'https://streams.example.test/live',
} as Channel;
const seed = () => ({
    ...initialState,
    playlists: playlistsAdapter.addMany(
        [
            { _id: 'source', favorites: [channel.url] } as PlaylistMeta,
            { _id: 'other', favorites: [] } as unknown as PlaylistMeta,
        ],
        { ...initialState.playlists, selectedId: 'source' }
    ),
});

it('keeps M3U membership unknown until that source hydrates and then applies a real removal', () => {
    let state = reducer(seed(), PlaylistActions.personalScopeChanged());
    expect(selectFavoritesReady.projector(state)).toBe(false);
    state = reducer(state, FavoritesActions.updateFavorites({ channel }));
    expect(state.playlists.entities['source']?.favorites).toEqual([]);
    state = reducer(
        state,
        FavoritesActions.hydrateFavorites({
            playlistId: 'source',
            channelIds: [channel.url],
        })
    );
    state = reducer(state, FavoritesActions.updateFavorites({ channel }));
    expect(state.playlists.entities['source']?.favorites).toEqual([]);
});

it('does not enable the active source when another source hydrates', () => {
    let state = reducer(seed(), PlaylistActions.personalScopeChanged());
    expect(selectFavoritesReady.projector(state)).toBe(false);
    state = reducer(
        state,
        FavoritesActions.hydrateFavorites({
            playlistId: 'other',
            channelIds: [],
        })
    );
    expect(selectFavoritesReady.projector(state)).toBe(false);
    state = reducer(state, FavoritesActions.updateFavorites({ channel }));
    expect(state.playlists.entities['source']?.favorites).toEqual([]);
});

it('keeps ordinary Default startup favorite actions available', () => {
    const state = reducer(
        seed(),
        FavoritesActions.updateFavorites({ channel })
    );
    expect(state.playlists.entities['source']?.favorites).toEqual([]);
});
