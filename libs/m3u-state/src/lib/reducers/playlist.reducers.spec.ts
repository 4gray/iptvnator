import { createReducer } from '@ngrx/store';
import { FavoritesActions, PlaylistActions } from '../actions';
import { playlistReducer } from './index';
import { selectFavoritesReady } from '../selectors';
import { playlistsAdapter } from '../playlists.state';
import { initialState } from '../state';
import { playlistReducers } from './playlist.reducers';
import { Channel, Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';

const reducer = createReducer(initialState, ...playlistReducers);

describe('playlistReducers', () => {
    it.each([undefined, [], [{ id: 'profile-channel' }]])(
        'preserves projected history on catalog refresh, history=%j',
        (recentlyViewed) => {
            const source = { _id: 'source', recentlyViewed } as Playlist;
            const loaded = reducer(
                initialState,
                PlaylistActions.loadPlaylistsSuccess({ playlists: [source] })
            );
            const raw = {
                ...source,
                recentlyViewed: [{ id: 'default-channel' }],
                playlist: { items: [] },
            } as Playlist;
            const refreshed = reducer(
                loaded,
                PlaylistActions.updatePlaylist({
                    playlistId: source._id,
                    playlist: raw,
                })
            );
            expect(
                refreshed.playlists.entities[source._id]?.recentlyViewed
            ).toEqual(recentlyViewed ?? []);
            expect(raw.recentlyViewed).toEqual([{ id: 'default-channel' }]);
            const hydrated = reducer(
                refreshed,
                PlaylistActions.hydrateSharedPlaylist({
                    playlistId: source._id,
                    playlist: raw,
                })
            );
            expect(
                hydrated.playlists.entities[source._id]?.recentlyViewed
            ).toEqual(raw.recentlyViewed);
        }
    );

    it('clears personal collections synchronously while keeping the shared source selected', () => {
        const source = {
            _id: 'source',
            title: 'Source',
            favorites: ['channel'],
            recentlyViewed: [{ id: 'channel' }],
        } as Playlist;
        const loaded = reducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [source] })
        );
        const selected = reducer(
            loaded,
            PlaylistActions.setActivePlaylist({ playlistId: source._id })
        );
        const switched = reducer(
            selected,
            PlaylistActions.personalScopeChanged()
        );
        expect(switched.playlists.selectedId).toBe(source._id);
        expect(switched.playlists.entities[source._id]).toEqual({
            ...source,
            favorites: [],
            recentlyViewed: [],
        });
        expect(loaded.playlists.entities[source._id]).toEqual(source);
    });

    it.each([[[]], [['incoming-channel']]])(
        'restores mounted favorites edits from the incoming projected inventory: %j',
        (favorites) => {
            const source = {
                _id: 'source',
                favorites: ['outgoing-channel'],
            } as Playlist;
            const channel = {
                id: 'channel',
                url: 'https://stream.example/live',
            } as Channel;
            let state = playlistReducer(
                initialState,
                PlaylistActions.loadPlaylistsSuccess({ playlists: [source] })
            );
            state = playlistReducer(
                state,
                PlaylistActions.setActivePlaylist({ playlistId: source._id })
            );
            state = { ...state, channels: [channel], active: channel };
            const mounted = state;
            state = playlistReducer(
                state,
                PlaylistActions.personalScopeChanged()
            );
            expect(selectFavoritesReady.projector(state)).toBe(false);
            expect(
                playlistReducer(
                    state,
                    FavoritesActions.updateFavorites({ channel })
                )
            ).toBe(state);
            state = playlistReducer(
                state,
                PlaylistActions.loadPlaylistsFailure()
            );
            expect(selectFavoritesReady.projector(state)).toBe(false);
            state = playlistReducer(
                state,
                PlaylistActions.loadPlaylistsSuccess({
                    playlists: [{ ...source, favorites }],
                    authoritative: true,
                })
            );
            expect(selectFavoritesReady.projector(state)).toBe(true);
            expect(state.channels).toBe(mounted.channels);
            expect(state.active).toBe(channel);
            expect(state.channelsLoading).toBe(false);
            state = playlistReducer(
                state,
                FavoritesActions.updateFavorites({ channel })
            );
            expect(state.playlists.entities[source._id]?.favorites).toEqual([
                ...favorites,
                channel.url,
            ]);
            state = playlistReducer(
                state,
                FavoritesActions.setFavorites({ channelIds: [channel.url] })
            );
            expect(state.playlists.entities[source._id]?.favorites).toEqual([
                channel.url,
            ]);
            state = playlistReducer(
                state,
                PlaylistActions.personalScopeChanged()
            );
            expect(selectFavoritesReady.projector(state)).toBe(false);
        }
    );

    it('keeps ordinary Default bootstrap readiness unchanged', () => {
        const state = reducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({
                playlists: [{ _id: 'source' } as Playlist],
                authoritative: true,
            })
        );
        expect(state.favoritesReady).toBeUndefined();
    });

    it.each(['url', 'userAgent'] as const)(
        'discards refresh channels captured before a %s edit',
        (field) => {
            const current = {
                _id: 'shared',
                title: 'Current name',
                url: 'https://provider.test/current',
                userAgent: 'Current agent',
                playlist: { items: [{ id: 'current', name: 'Current' }] },
            } as Playlist;
            const state = {
                ...initialState,
                channels: current.playlist!.items as Channel[],
                playlists: {
                    ...playlistsAdapter.addOne(current, initialState.playlists),
                    selectedId: current._id,
                },
            };
            const delayed = {
                ...current,
                [field]: 'old',
                playlist: { items: [{ id: 'old', name: 'Old' }] },
            } as Playlist;
            expect(
                reducer(
                    state,
                    PlaylistActions.updatePlaylist({
                        playlistId: current._id,
                        playlist: delayed,
                    })
                )
            ).toBe(state);
        }
    );
    it('publishes visibility only on the edited source and keeps it through a delayed refresh', () => {
        const source = {
            _id: 'synthetic',
            title: 'Synthetic',
            playlist: { items: [] },
        } as unknown as Playlist;
        const other = { ...source, _id: 'other' };
        const loaded = reducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [source, other] })
        );
        const hiddenStalkerCategories = { vod: ['one'] };
        const saved = reducer(
            loaded,
            PlaylistActions.stalkerCategoryVisibilitySaved({
                playlistId: source._id,
                hiddenStalkerCategories,
            })
        );
        const next = reducer(
            saved,
            PlaylistActions.updateManyPlaylists({
                playlists: [{ ...source, hiddenStalkerCategories: {} }],
            })
        );
        expect(
            next.playlists.entities[source._id]?.hiddenStalkerCategories
        ).toEqual(hiddenStalkerCategories);
        expect(next.playlists.entities[other._id]).toBe(
            loaded.playlists.entities[other._id]
        );
    });
    it('drops removed source metadata without duplicating the active channel payload', () => {
        const before = {
            _id: 'shared',
            title: 'Before',
            referrer: 'https://old.test',
            stalkerDeviceId1: 'old-device',
            stalkerToken: 'old-session',
            playlist: { items: [{ name: 'Cached' }] },
        } as Playlist;
        const state = {
            ...initialState,
            channels: before.playlist.items,
            playlists: {
                ...playlistsAdapter.addOne(before, initialState.playlists),
                selectedId: before._id,
            },
        };
        const incoming = {
            _id: 'shared',
            title: 'After',
            count: 1,
            importDate: '',
            autoRefresh: false,
        };
        const next = reducer(
            state,
            PlaylistActions.loadPlaylistsSuccess({
                playlists: [incoming],
                authoritative: true,
            })
        );
        expect(next.playlists.entities['shared']).toEqual(incoming);
        expect(next.channels).toBe(state.channels);
        expect(next.playlists.selectedId).toBe(before._id);
    });
    it('does not recreate a removed source after delayed shared hydration', () => {
        const playlist = {
            _id: 'removed-source',
            title: 'Synthetic removed source',
            count: 1,
            importDate: '',
            lastUsage: '',
            playlist: { items: [{ name: 'Synthetic channel' }] },
        } as Playlist;
        const next = reducer(
            initialState,
            PlaylistActions.hydrateSharedPlaylist({
                playlistId: playlist._id,
                playlist,
            })
        );
        expect(next.playlists).toBe(initialState.playlists);
        expect(next.channels).toBe(initialState.channels);
    });

    it('rehydrates an open shared M3U with the latest parsed channels', () => {
        const playlist = {
            _id: 'shared',
            title: 'Before',
            count: 1,
            importDate: '2026-01-01',
            lastUsage: '',
            autoRefresh: false,
            playlist: { items: [{ name: 'Old channel' }] },
            favorites: ['local-favorite'],
        } as Playlist;
        const state = {
            ...initialState,
            channels: playlist.playlist.items,
            playlists: {
                ...playlistsAdapter.addOne(playlist, initialState.playlists),
                selectedId: playlist._id,
            },
        };
        const updated = {
            ...playlist,
            title: 'After',
            playlist: { items: [{ name: 'New channel' }] },
        };
        const next = reducer(
            state,
            PlaylistActions.hydrateSharedPlaylist({
                playlistId: playlist._id,
                playlist: updated,
            })
        );
        expect(next.channels).toEqual(updated.playlist.items);
        expect(
            (next.playlists.entities[playlist._id] as Playlist)?.playlist
        ).toBeUndefined();
        expect(next.playlists.entities[playlist._id]?.title).toBe('After');
        expect(updated.playlist.items).toEqual([{ name: 'New channel' }]);
        expect(next.playlists.entities[playlist._id]?.favorites).toEqual([
            'local-favorite',
        ]);
    });
    it('applies remote renames and deletions without retaining a second payload', () => {
        const kept = {
            _id: 'keep',
            title: 'Before',
            count: 1,
            importDate: '2026-01-01',
            autoRefresh: false,
            playlist: { items: [{ name: 'Channel' }] },
        } as Playlist;
        const removed = { ...kept, _id: 'removed' };
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addMany(
                [kept, removed],
                initialState.playlists
            ),
        };
        const next = reducer(
            state,
            PlaylistActions.loadPlaylistsSuccess({
                playlists: [{ ...kept, title: 'After' }],
                authoritative: true,
            })
        );
        expect(next.playlists.entities['keep']?.title).toBe('After');
        expect(
            (next.playlists.entities['keep'] as Playlist)?.playlist
        ).toBeUndefined();
        expect(next.playlists.entities['removed']).toBeUndefined();
    });
    it('updates an edited M3U URL and file path in metadata (#1677)', () => {
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addMany(
                [
                    { _id: 'web', url: 'https://old.example/a.m3u' },
                    { _id: 'file', filePath: '/old/a.m3u' },
                ] as PlaylistMeta[],
                initialState.playlists
            ),
        };
        const withUrl = reducer(
            state,
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: 'web',
                    url: 'https://new.example/a.m3u',
                } as PlaylistMeta,
            })
        );
        const next = reducer(
            withUrl,
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    _id: 'file',
                    filePath: '/new/a.m3u',
                } as PlaylistMeta,
            })
        );
        expect(next.playlists.entities['web']?.url).toBe(
            'https://new.example/a.m3u'
        );
        expect(next.playlists.entities['file']?.filePath).toBe('/new/a.m3u');
    });
    it('keeps explicit empty Xtream selections in metadata and retains them on unrelated edits', () => {
        const playlist = {
            _id: 'xc',
            xtreamContentTypes: ['live'],
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(
                playlist,
                initialState.playlists
            ),
        };
        const disabled = reducer(
            state,
            PlaylistActions.updatePlaylistMeta({
                playlist: { ...playlist, xtreamContentTypes: [] },
            })
        );
        expect(disabled.playlists.entities['xc']?.xtreamContentTypes).toEqual(
            []
        );
        const renamed = reducer(
            disabled,
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: 'xc', title: 'Renamed' } as PlaylistMeta,
            })
        );
        expect(renamed.playlists.entities['xc']?.xtreamContentTypes).toEqual(
            []
        );
    });
    it('keeps a failed initial inventory unready until a retry succeeds', () => {
        const failed = reducer(
            initialState,
            PlaylistActions.loadPlaylistsFailure()
        );
        expect(failed.playlists.loadFailed).toBe(true);
        expect(failed.playlists.allPlaylistsLoaded).toBe(false);
        const retrying = reducer(failed, PlaylistActions.loadPlaylists());
        expect(retrying.playlists.loadFailed).toBe(false);
        expect(retrying.playlists.allPlaylistsLoaded).toBe(false);
        const recovered = reducer(
            retrying,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [] })
        );
        expect(recovered.playlists.loadFailed).toBe(false);
        expect(recovered.playlists.allPlaylistsLoaded).toBe(true);
    });

    it('clears readiness when a backup replaces an already loaded inventory', () => {
        const loaded = reducer(
            initialState,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [] })
        );
        const emptied = reducer(loaded, PlaylistActions.removeAllPlaylists());
        const loading = reducer(emptied, PlaylistActions.loadPlaylists());
        expect(loading.playlists.allPlaylistsLoaded).toBe(false);
        const failed = reducer(loading, PlaylistActions.loadPlaylistsFailure());
        expect(failed.playlists.allPlaylistsLoaded).toBe(false);
        expect(failed.playlists.loadFailed).toBe(true);
        const retrying = reducer(failed, PlaylistActions.loadPlaylists());
        expect(retrying.playlists.allPlaylistsLoaded).toBe(false);
        expect(retrying.playlists.loadFailed).toBe(false);
        const recovered = reducer(
            retrying,
            PlaylistActions.loadPlaylistsSuccess({ playlists: [] })
        );
        expect(recovered.playlists.allPlaylistsLoaded).toBe(true);
        expect(recovered.playlists.loadFailed).toBe(false);
    });

    it('persists updateDate and hiddenGroupTitles when playlist meta is updated', () => {
        const existingPlaylist: PlaylistMeta = {
            _id: 'playlist-1',
            title: 'Xtream Playlist',
            count: 0,
            importDate: '2026-03-28T00:00:00.000Z',
            autoRefresh: false,
            serverUrl: 'http://localhost:8080',
            username: 'demo',
            password: 'secret',
        };
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(
                existingPlaylist,
                initialState.playlists
            ),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    ...existingPlaylist,
                    hiddenGroupTitles: ['Movies', 'News'],
                    updateDate: 1712145600000,
                },
            })
        );

        expect(nextState.playlists.entities['playlist-1']?.updateDate).toBe(
            1712145600000
        );
        expect(
            nextState.playlists.entities['playlist-1']?.hiddenGroupTitles
        ).toEqual(['Movies', 'News']);
    });

    it('updates a resolved Stalker connection and projects the transient session patch', () => {
        const existingPlaylist = {
            _id: 'stalker-1',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-08-08T00:00:00.000Z',
            portalUrl: 'https://old.example.com/portal.php',
            macAddress: '00:1A:79:AA:BB:CC',
            isFullStalkerPortal: false,
            stalkerSerialNumber: 'OLD-SERIAL',
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(
                existingPlaylist,
                initialState.playlists
            ),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    ...existingPlaylist,
                    portalUrl: 'https://new.example.com/server/load.php',
                    isFullStalkerPortal: true,
                    macAddress: '00:1A:79:DD:EE:FF',
                    username: 'subscriber',
                    password: 'secret',
                    stalkerSerialNumber: 'NEW-SERIAL',
                    stalkerDeviceId1: 'DEVICE-1',
                    stalkerDeviceId2: 'DEVICE-2',
                    stalkerSignature1: 'SIGNATURE-1',
                    stalkerSignature2: 'SIGNATURE-2',
                    stalkerSessionPatch: {
                        stalkerToken: 'NEW_TOKEN',
                        stalkerSessionIdentity: 'new-fingerprint',
                        stalkerWatchdogTimeout: 90,
                        stalkerTimeslot: 3,
                        stalkerAccountInfo: {
                            login: 'subscriber',
                            status: 1,
                        },
                    },
                },
            })
        );
        const stored = nextState.playlists.entities['stalker-1'];

        expect(stored).toEqual(
            expect.objectContaining({
                portalUrl: 'https://new.example.com/server/load.php',
                isFullStalkerPortal: true,
                macAddress: '00:1A:79:DD:EE:FF',
                username: 'subscriber',
                password: 'secret',
                stalkerSerialNumber: 'NEW-SERIAL',
                stalkerDeviceId1: 'DEVICE-1',
                stalkerDeviceId2: 'DEVICE-2',
                stalkerSignature1: 'SIGNATURE-1',
                stalkerSignature2: 'SIGNATURE-2',
                stalkerToken: 'NEW_TOKEN',
                stalkerSessionIdentity: 'new-fingerprint',
                stalkerWatchdogTimeout: 90,
                stalkerTimeslot: 3,
                stalkerAccountInfo: {
                    login: 'subscriber',
                    status: 1,
                },
            })
        );
        expect(stored).not.toHaveProperty('stalkerSessionPatch');
    });

    it('clears the active Stalker session when the transient patch is null', () => {
        const existingPlaylist = {
            _id: 'stalker-1',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-08-08T00:00:00.000Z',
            portalUrl: 'https://old.example.com/server/load.php',
            macAddress: '00:1A:79:AA:BB:CC',
            stalkerToken: 'OLD_TOKEN',
            stalkerSessionIdentity: 'old-fingerprint',
            stalkerWatchdogTimeout: 120,
            stalkerTimeslot: 7,
            stalkerAccountInfo: { login: 'old-user' },
        } as Playlist;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(
                existingPlaylist,
                initialState.playlists
            ),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylistMeta({
                playlist: {
                    ...existingPlaylist,
                    stalkerSessionPatch: null,
                },
            })
        );
        const stored = nextState.playlists.entities['stalker-1'];

        expect(stored).toEqual(
            expect.objectContaining({
                stalkerToken: undefined,
                stalkerSessionIdentity: undefined,
                stalkerWatchdogTimeout: undefined,
                stalkerTimeslot: undefined,
                stalkerAccountInfo: undefined,
            })
        );
        expect(stored).not.toHaveProperty('stalkerSessionPatch');
    });

    it('updates the active playlist channel cache and clears loading on playlist refresh', () => {
        const refreshedChannel = {
            epgParams: '',
            http: {
                origin: '',
                referrer: '',
                'user-agent': '',
            },
            id: 'channel-1',
            name: 'Refreshed TV',
            radio: 'false',
            tvg: {
                id: 'channel-1',
                logo: '',
                name: 'Refreshed TV',
                rec: '',
                url: '',
            },
            url: 'https://example.com/refreshed.m3u8',
        } as Channel;
        const existingPlaylist: PlaylistMeta = {
            _id: 'playlist-1',
            count: 1,
            importDate: '2026-03-28T00:00:00.000Z',
            title: 'Playlist One',
        } as PlaylistMeta;
        const refreshedPlaylist = {
            playlist: {
                items: [refreshedChannel],
            },
        } as Playlist;
        const state = {
            ...initialState,
            channelsLoading: true,
            playlists: playlistsAdapter.addOne(existingPlaylist, {
                ...initialState.playlists,
                selectedId: 'playlist-1',
            }),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylist({
                playlist: refreshedPlaylist,
                playlistId: 'playlist-1',
            })
        );

        expect(nextState.channels).toEqual([refreshedChannel]);
        expect(nextState.channelsLoading).toBe(false);
    });

    it.each([undefined, '', 'Replacement/2.0'])(
        'retains the saved User-Agent when a refresh carries an absent or superseded agent: %s',
        (userAgent) => {
            const existing = {
                _id: 'playlist-1',
                userAgent: 'IPTVnator-Test/1.0',
            } as PlaylistMeta;
            const state = {
                ...initialState,
                playlists: playlistsAdapter.addOne(
                    existing,
                    initialState.playlists
                ),
            };
            const nextState = reducer(
                state,
                PlaylistActions.updatePlaylist({
                    playlistId: existing._id,
                    playlist: {
                        playlist: { items: [] },
                        ...(userAgent !== undefined ? { userAgent } : {}),
                    } as Playlist,
                })
            );
            expect(nextState.playlists.entities[existing._id]?.userAgent).toBe(
                existing.userAgent
            );
            if (userAgent !== undefined) expect(nextState).toBe(state);
        }
    );

    it('accepts a changed User-Agent from authoritative source hydration', () => {
        const existing = {
            _id: 'shared',
            userAgent: 'Old agent',
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(
                existing,
                initialState.playlists
            ),
        };
        const updated = {
            ...existing,
            userAgent: 'New agent',
            playlist: { items: [] },
        } as Playlist;
        const next = reducer(
            state,
            PlaylistActions.hydrateSharedPlaylist({
                playlistId: existing._id,
                playlist: updated,
            })
        );
        expect(next.playlists.entities[existing._id]?.userAgent).toBe(
            'New agent'
        );
    });

    it('keeps hiddenGroupTitles on playlist refresh when the refreshed payload omits them', () => {
        const existingPlaylist: PlaylistMeta = {
            _id: 'playlist-1',
            count: 1,
            hiddenGroupTitles: ['Radio-de'],
            importDate: '2026-03-28T00:00:00.000Z',
            title: 'Playlist One',
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(existingPlaylist, {
                ...initialState.playlists,
                selectedId: 'playlist-1',
            }),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylist({
                playlist: {
                    playlist: {
                        items: [],
                    },
                } as Playlist,
                playlistId: 'playlist-1',
            })
        );

        expect(
            nextState.playlists.entities['playlist-1']?.hiddenGroupTitles
        ).toEqual(['Radio-de']);
    });

    it('keeps autoRefresh enabled on playlist refresh when the parser payload defaults it to false', () => {
        const existingPlaylist: PlaylistMeta = {
            _id: 'playlist-1',
            autoRefresh: true,
            count: 1,
            importDate: '2026-03-28T00:00:00.000Z',
            title: 'Playlist One',
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(existingPlaylist, {
                ...initialState.playlists,
                selectedId: 'playlist-1',
            }),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylist({
                playlist: {
                    autoRefresh: false,
                    playlist: {
                        items: [],
                    },
                } as Playlist,
                playlistId: 'playlist-1',
            })
        );

        expect(nextState.playlists.entities['playlist-1']?.autoRefresh).toBe(
            true
        );
    });

    it('keeps autoRefresh disabled on playlist refresh when the existing playlist has it disabled', () => {
        const existingPlaylist: PlaylistMeta = {
            _id: 'playlist-1',
            autoRefresh: false,
            count: 1,
            importDate: '2026-03-28T00:00:00.000Z',
            title: 'Playlist One',
        } as PlaylistMeta;
        const state = {
            ...initialState,
            playlists: playlistsAdapter.addOne(existingPlaylist, {
                ...initialState.playlists,
                selectedId: 'playlist-1',
            }),
        };

        const nextState = reducer(
            state,
            PlaylistActions.updatePlaylist({
                playlist: {
                    autoRefresh: true,
                    playlist: {
                        items: [],
                    },
                } as Playlist,
                playlistId: 'playlist-1',
            })
        );

        expect(nextState.playlists.entities['playlist-1']?.autoRefresh).toBe(
            false
        );
    });

    it('keeps only metas in the entity map: the channel list is never stored twice', () => {
        const channel = { id: 'c1', name: 'One', url: 'http://x/1' } as Channel;
        const full = {
            _id: 'p1',
            title: 'Full record',
            count: 1,
            importDate: '2026-03-28T00:00:00.000Z',
            playlist: { items: [channel] },
            items: [channel],
            header: { raw: '#EXTM3U' },
        } as Playlist;
        const payloadOf = (state: typeof initialState) => {
            const entity = state.playlists.entities['p1'] as Playlist;
            return [entity.playlist, entity.items, entity.header];
        };

        const added = reducer(
            initialState,
            PlaylistActions.addPlaylist({ playlist: full })
        );
        expect(added.playlists.entities['p1']?.title).toBe('Full record');
        expect(payloadOf(added)).toEqual([undefined, undefined, undefined]);

        const byUrl = reducer(
            initialState,
            PlaylistActions.handleAddingPlaylistByUrl({
                isTemporary: false,
                playlist: full,
            })
        );
        expect(payloadOf(byUrl)).toEqual([undefined, undefined, undefined]);

        const refreshed = reducer(
            {
                ...added,
                playlists: { ...added.playlists, selectedId: 'p1' },
            },
            PlaylistActions.updatePlaylist({ playlist: full, playlistId: 'p1' })
        );
        expect(refreshed.channels).toEqual([channel]);
        expect(refreshed.playlists.entities['p1']?.count).toBe(1);
        expect(payloadOf(refreshed)).toEqual([undefined, undefined, undefined]);

        const many = reducer(
            initialState,
            PlaylistActions.addManyPlaylists({ playlists: [full] })
        );
        expect(payloadOf(many)).toEqual([undefined, undefined, undefined]);
        const updatedMany = reducer(
            many,
            PlaylistActions.updateManyPlaylists({ playlists: [full] })
        );
        expect(payloadOf(updatedMany)).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
        // The action payload itself is left intact for the effects that persist it.
        expect(full.playlist.items).toEqual([channel]);
    });
});
