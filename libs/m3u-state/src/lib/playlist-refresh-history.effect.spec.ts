import { Injector, runInInjectionContext } from '@angular/core';
import { Actions } from '@ngrx/effects';
import { Store, createReducer } from '@ngrx/store';
import {
    EpgSourceSettingsService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { EMPTY, Subject, of } from 'rxjs';
import { PlaylistActions } from './actions';
import { PlaylistEffects } from './effects';
import { initialState } from './state';
import { playlistReducers } from './reducers/playlist.reducers';

it.each(['persist', 'already persisted', 'bulk'])(
    'keeps scoped history through the %s refresh effect',
    (mode) => {
        const reducer = createReducer(initialState, ...playlistReducers);
        const projected = {
            _id: 'source',
            recentlyViewed: [{ id: 'profile-channel' }],
            favorites: ['profile-channel'],
            playlist: { items: [] },
        } as Playlist;
        const raw = {
            ...projected,
            recentlyViewed: [{ id: 'default-channel' }],
            favorites: ['default-channel'],
        } as Playlist;
        let state = reducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [projected] })
        );
        const actions = new Subject();
        const service = {
            updatePlaylist: jest.fn(() => of(raw)),
            updateManyPlaylists: jest.fn(() => of([raw])),
        };
        const injector = Injector.create({
            parent: { get: () => ({}) } as unknown as Injector,
            providers: [
                { provide: Actions, useValue: new Actions(actions) },
                {
                    provide: Store,
                    useValue: {
                        select: () => EMPTY,
                        dispatch: (action: Parameters<typeof reducer>[1]) => {
                            state = reducer(state, action);
                        },
                    },
                },
                { provide: PlaylistsService, useValue: service },
                {
                    provide: EpgSourceSettingsService,
                    useValue: {
                        revision: () => 0,
                        retainCurrentSources: (urls: string[]) => urls,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: () => ({ epgUrl: [] }) },
                },
            ],
        });
        const effects = runInInjectionContext(
            injector,
            () => new PlaylistEffects()
        );
        const subscription =
            mode === 'bulk'
                ? effects.updateManyPlaylists$.subscribe()
                : effects.updatePlaylist$.subscribe();
        const action =
            mode === 'bulk'
                ? PlaylistActions.updateManyPlaylists({ playlists: [raw] })
                : PlaylistActions.updatePlaylist({
                      playlistId: raw._id,
                      playlist: raw,
                      persist: mode !== 'already persisted',
                  });
        state = reducer(state, action);
        actions.next(action);
        expect(state.playlists.entities['source']?.recentlyViewed).toEqual(
            projected.recentlyViewed
        );
        expect(state.playlists.entities['source']?.favorites).toEqual(
            projected.favorites
        );
        subscription.unsubscribe();
    }
);
