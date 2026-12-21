import { on } from '@ngrx/store';
import { Channel, Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    resolvePlaylistEpgSourceState,
    playlistRefreshMatchesSource,
    retainPlaylistRefreshSource,
} from '@iptvnator/shared/m3u-utils';
import { PlaylistActions } from '../actions';
import { playlistsAdapter } from '../playlists.state';
import { PlaylistState } from '../state';

/** Keep channel payloads out of the long-lived playlist metadata map. */
function toEntityMeta(playlist: PlaylistMeta): PlaylistMeta {
    const meta: PlaylistMeta & Partial<Playlist> = { ...playlist };
    delete meta.playlist;
    delete meta.items;
    delete meta.header;
    return meta;
}

/** Catalog payloads must retain the personal state already projected in the store. */
function retainPersonalProjection(current?: PlaylistMeta) {
    return {
        favorites: current?.favorites ?? [],
        recentlyViewed: current?.recentlyViewed ?? [],
        hiddenStalkerCategories: current?.hiddenStalkerCategories,
        channelVisibility: current?.channelVisibility,
    };
}

export const playlistReducers = [
    on(PlaylistActions.personalScopeChanged, (state): PlaylistState => ({
        ...state,
        favoritesReady: [],
        playlists: playlistsAdapter.map(
            (playlist) => ({ ...playlist, favorites: [], recentlyViewed: [] }),
            state.playlists
        ),
    })),
    on(PlaylistActions.loadPlaylists, (state): PlaylistState => ({
        ...state,
        playlists: {
            ...state.playlists,
            allPlaylistsLoaded: false,
            loadFailed: false,
        },
    })),
    on(PlaylistActions.loadPlaylistsFailure, (state): PlaylistState => ({
        ...state,
        playlists: { ...state.playlists, loadFailed: true },
    })),
    on(PlaylistActions.loadPlaylistsSuccess, (state, action): PlaylistState => {
        return {
            ...state,
            // The authoritative inventory already contains scope-verified memberships.
            ...(action.authoritative && state.favoritesReady
                ? {
                      favoritesReady: action.playlists.map(
                          (playlist) => playlist._id
                      ),
                  }
                : {}),
            playlists: (action.authoritative
                ? playlistsAdapter.setAll
                : playlistsAdapter.addMany)(
                action.playlists.map(toEntityMeta),
                {
                    ...state.playlists,
                    ...(action.authoritative &&
                    !action.playlists.some(
                        (playlist) =>
                            playlist._id === state.playlists.selectedId
                    )
                        ? { selectedId: '' }
                        : {}),
                    allPlaylistsLoaded: true,
                    loadFailed: false,
                }
            ),
        };
    }),
    on(
        PlaylistActions.playlistRemovalCommitted,
        (state, action): PlaylistState => {
            const playlists = playlistsAdapter.removeOne(
                action.playlistId,
                state.playlists
            );
            return {
                ...state,
                playlists: {
                    ...playlists,
                    selectedId:
                        state.playlists.selectedId === action.playlistId
                            ? ''
                            : playlists.selectedId,
                },
            };
        }
    ),
    on(
        PlaylistActions.updatePlaylist,
        PlaylistActions.hydrateSharedPlaylist,
        (state, action): PlaylistState => {
            const isActivePlaylist =
                state.playlists.selectedId === action.playlistId;
            const currentPlaylist = state.playlists.entities[action.playlistId];
            const refresh =
                action.type === PlaylistActions.updatePlaylist.type ||
                action.catalogOnly;
            if (
                refresh &&
                !playlistRefreshMatchesSource(currentPlaylist, action.playlist)
            )
                return state;
            const autoImportEpg =
                currentPlaylist?.autoImportEpg ?? action.playlist.autoImportEpg;
            const epgSourceState = resolvePlaylistEpgSourceState({
                autoImportEpg,
                detectedEpgUrls:
                    action.playlist.detectedEpgUrls ??
                    currentPlaylist?.detectedEpgUrls,
                enabledEpgUrls:
                    action.playlist.epgUrls ?? currentPlaylist?.epgUrls,
                manualEpgUrls:
                    action.playlist.manualEpgUrls ??
                    currentPlaylist?.manualEpgUrls,
                disabledEpgUrls:
                    action.playlist.disabledEpgUrls ??
                    currentPlaylist?.disabledEpgUrls,
            });
            return {
                ...state,
                channels: isActivePlaylist
                    ? (action.playlist.playlist.items as Channel[])
                    : state.channels,
                channelsLoading: isActivePlaylist
                    ? false
                    : state.channelsLoading,
                playlists: currentPlaylist
                    ? playlistsAdapter.setOne(
                          toEntityMeta({
                              ...currentPlaylist,
                              ...action.playlist,
                              ...(autoImportEpg !== undefined
                                  ? { autoImportEpg }
                                  : {}),
                              _id: action.playlistId,
                              updateDate: Date.now(),
                              count: action.playlist.playlist.items.length,
                              userAgent:
                                  action.playlist.userAgent ??
                                  currentPlaylist?.userAgent,
                              ...(refresh
                                  ? {
                                        ...retainPlaylistRefreshSource(
                                            currentPlaylist
                                        ),
                                        ...retainPersonalProjection(
                                            currentPlaylist
                                        ),
                                    }
                                  : {
                                        favorites:
                                            currentPlaylist.favorites ?? [],
                                    }),
                              epgUrls: epgSourceState.epgUrls,
                              detectedEpgUrls: epgSourceState.detectedEpgUrls,
                              manualEpgUrls: epgSourceState.manualEpgUrls,
                              disabledEpgUrls: epgSourceState.disabledEpgUrls,
                              autoRefresh:
                                  currentPlaylist?.autoRefresh ??
                                  action.playlist.autoRefresh,
                          }),
                          state.playlists
                      )
                    : state.playlists,
            };
        }
    ),
    on(PlaylistActions.addPlaylist, (state, action): PlaylistState => {
        return {
            ...state,
            playlists: playlistsAdapter.addOne(
                toEntityMeta(action.playlist),
                state.playlists
            ),
        };
    }),
    on(PlaylistActions.addManyPlaylists, (state, action): PlaylistState => {
        return {
            ...state,
            playlists: playlistsAdapter.addMany(
                action.playlists.map(toEntityMeta),
                state.playlists
            ),
        };
    }),
    on(PlaylistActions.setActivePlaylist, (state, action): PlaylistState => {
        return {
            ...state,
            playlists: {
                ...state.playlists,
                selectedId: action.playlistId,
            },
        };
    }),
    on(
        PlaylistActions.updatePlaylistPositions,
        (state, action): PlaylistState => {
            return {
                ...state,
                playlists: playlistsAdapter.updateMany(
                    action.positionUpdates,
                    state.playlists
                ),
            };
        }
    ),
    on(
        PlaylistActions.xtreamStartupRefreshCommitted,
        (state, action): PlaylistState => ({
            ...state,
            playlists: playlistsAdapter.updateOne(
                {
                    id: action.playlistId,
                    changes: { updateDate: action.updateDate },
                },
                state.playlists
            ),
        })
    ),
    on(
        PlaylistActions.stalkerCategoryVisibilitySaved,
        (state, action): PlaylistState => ({
            ...state,
            playlists: playlistsAdapter.updateOne(
                {
                    id: action.playlistId,
                    changes: {
                        hiddenStalkerCategories: action.hiddenStalkerCategories,
                    },
                },
                state.playlists
            ),
        })
    ),
    on(
        PlaylistActions.channelVisibilitySaved,
        (state, action): PlaylistState => ({
            ...state,
            playlists: playlistsAdapter.updateOne(
                {
                    id: action.playlistId,
                    changes: { channelVisibility: action.channelVisibility },
                },
                state.playlists
            ),
        })
    ),
    on(PlaylistActions.updatePlaylistMeta, (state, action): PlaylistState => {
        const p = action.playlist;
        return {
            ...state,
            playlists: playlistsAdapter.updateOne(
                {
                    id: p._id,
                    changes: {
                        ...(p.title != null ? { title: p.title } : {}),
                        ...(p.autoRefresh != null
                            ? { autoRefresh: p.autoRefresh }
                            : {}),
                        ...(p.userAgent != null
                            ? { userAgent: p.userAgent }
                            : {}),
                        ...(p.referrer !== undefined
                            ? { referrer: p.referrer }
                            : {}),
                        ...(p.origin !== undefined ? { origin: p.origin } : {}),
                        // An M3U source edited in the details dialog (#1677).
                        ...(p.url != null ? { url: p.url } : {}),
                        ...(p.filePath != null ? { filePath: p.filePath } : {}),
                        ...(p.serverUrl != null
                            ? { serverUrl: p.serverUrl }
                            : {}),
                        ...(p.xtreamContentTypes !== undefined
                            ? { xtreamContentTypes: p.xtreamContentTypes }
                            : {}),
                        ...(p.username != null ? { username: p.username } : {}),
                        ...(p.password != null ? { password: p.password } : {}),
                        ...(p.macAddress != null
                            ? { macAddress: p.macAddress }
                            : {}),
                        ...(p.portalUrl != null
                            ? { portalUrl: p.portalUrl }
                            : {}),
                        ...(p.isFullStalkerPortal !== undefined
                            ? {
                                  isFullStalkerPortal: p.isFullStalkerPortal,
                              }
                            : {}),
                        ...(p.stalkerSerialNumber !== undefined
                            ? {
                                  stalkerSerialNumber: p.stalkerSerialNumber,
                              }
                            : {}),
                        ...(p.stalkerDeviceId1 !== undefined
                            ? { stalkerDeviceId1: p.stalkerDeviceId1 }
                            : {}),
                        ...(p.stalkerDeviceId2 !== undefined
                            ? { stalkerDeviceId2: p.stalkerDeviceId2 }
                            : {}),
                        ...(p.stalkerSignature1 !== undefined
                            ? { stalkerSignature1: p.stalkerSignature1 }
                            : {}),
                        ...(p.stalkerSignature2 !== undefined
                            ? { stalkerSignature2: p.stalkerSignature2 }
                            : {}),
                        ...(p.stalkerSessionPatch !== undefined
                            ? {
                                  stalkerToken:
                                      p.stalkerSessionPatch?.stalkerToken,
                                  stalkerSessionIdentity:
                                      p.stalkerSessionPatch
                                          ?.stalkerSessionIdentity,
                                  stalkerWatchdogTimeout:
                                      p.stalkerSessionPatch
                                          ?.stalkerWatchdogTimeout,
                                  stalkerTimeslot:
                                      p.stalkerSessionPatch?.stalkerTimeslot,
                                  stalkerAccountInfo:
                                      p.stalkerSessionPatch?.stalkerAccountInfo,
                              }
                            : {}),
                        ...(p.favorites != null
                            ? { favorites: p.favorites }
                            : {}),
                        ...(p.recentlyViewed != null
                            ? { recentlyViewed: p.recentlyViewed }
                            : {}),
                        ...(p.hiddenGroupTitles != null
                            ? { hiddenGroupTitles: p.hiddenGroupTitles }
                            : {}),
                        ...(p.epgUrls != null ? { epgUrls: p.epgUrls } : {}),
                        ...(p.detectedEpgUrls != null
                            ? { detectedEpgUrls: p.detectedEpgUrls }
                            : {}),
                        ...(p.manualEpgUrls != null
                            ? { manualEpgUrls: p.manualEpgUrls }
                            : {}),
                        ...(p.disabledEpgUrls != null
                            ? { disabledEpgUrls: p.disabledEpgUrls }
                            : {}),
                        ...(p.updateDate !== undefined
                            ? { updateDate: p.updateDate }
                            : {}),
                    },
                },
                state.playlists
            ),
        };
    }),
    on(PlaylistActions.updateManyPlaylists, (state, action): PlaylistState => {
        return {
            ...state,
            playlists: playlistsAdapter.updateMany(
                action.playlists.map((updatedPlaylist) => {
                    const current =
                        state.playlists.entities[updatedPlaylist._id];
                    return {
                        id: updatedPlaylist._id,
                        changes: {
                            ...toEntityMeta(updatedPlaylist),
                            ...retainPersonalProjection(current),
                            updateDate: Date.now(),
                        },
                    };
                }),
                state.playlists
            ),
        };
    }),
    on(PlaylistActions.removeAllPlaylists, (state): PlaylistState => {
        const playlists = playlistsAdapter.removeAll(state.playlists);
        return {
            ...state,
            playlists: {
                ...playlists,
                selectedId: '',
            },
        };
    }),
    on(
        PlaylistActions.handleAddingPlaylistByUrl,
        (state, action): PlaylistState => {
            if (action.isTemporary) {
                return {
                    ...state,
                    channelsLoading: false,
                    channels: action.playlist.playlist.items as Channel[],
                };
            } else {
                return {
                    ...state,
                    playlists: playlistsAdapter.addOne(
                        toEntityMeta(action.playlist),
                        state.playlists
                    ),
                };
            }
        }
    ),
];
