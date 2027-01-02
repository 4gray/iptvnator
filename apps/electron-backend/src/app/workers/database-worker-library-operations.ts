/** Database worker operations: TMDB metadata, title matching, VOD source pins, favorites, recent items and playback positions. */
import type {
    CatalogTitleMatchOptions,
    ElectronBridgeFavoriteReorderUpdate,
    ElectronBridgeRecentItemsBatchItem,
    ElectronBridgeXtreamDeferredLiveHistory,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
import type {
    LiveChannelCopiesRequest,
    StreamPassportKey,
    StreamPassportUpdate,
    VodSourcePin,
} from '@iptvnator/shared/interfaces';
import {
    addFavorite,
    getAllGlobalFavorites,
    getFavorites,
    getFavoritesForBackup,
    getGlobalFavorites,
    isFavorite,
    removeFavorite,
    reorderGlobalFavorites,
} from '../database/operations/favorites.operations';
import {
    clearAllPlaybackPositions,
    replaceAllPlaybackPositions,
    clearPlaybackPosition,
    clearPlaybackPositionsBatch,
    getAllPlaybackPositions,
    getPlaybackPosition,
    getRecentPlaybackPositions,
    getSeriesPlaybackPositions,
    savePlaybackPosition,
    savePlaybackPositionsBatch,
} from '../database/operations/playback-position.operations';
import {
    addRecentItem,
    clearPlaylistRecentItems,
    clearRecentlyViewed,
    deferLiveHistory,
    getRecentItems,
    getRecentlyViewed,
    removeRecentItem,
    removeRecentItemsBatch,
} from '../database/operations/recently-viewed.operations';
import { findLiveChannelCopies } from '../database/operations/live-channel-copies.operations';
import {
    getStreamPassports,
    saveStreamPassport,
} from '../database/operations/stream-passport.operations';
import { matchLibraryTitles } from '../database/operations/title-match.operations';
import {
    findTitleSources,
    type FindTitleSourcesRequest,
} from '../database/operations/title-sources.operations';
import {
    clearTmdbMetadata,
    getTmdbCacheStats,
    getTmdbMetadata,
    setTmdbMetadata,
} from '../database/operations/tmdb.operations';
import {
    clearVodSourcePin,
    getVodSourcePin,
    clearVodSourcePinsForPlaylist,
    replaceVodSourcePinsForPlaylist,
    listVodSourcePinsForPlaylist,
    setVodSourcePin,
} from '../database/operations/vod-source-pin.operations';

import type { WorkerOperationTable } from './database-worker-operation-context';

export const LIBRARY_OPERATIONS: WorkerOperationTable = {
    DB_GET_TMDB_METADATA: ({ db, message }) => {
        const payload = message.payload as {
            mediaType: 'movie' | 'tv';
            lookupKey: string;
            language: string;
        };
        return getTmdbMetadata(
            db,
            payload.mediaType,
            payload.lookupKey,
            payload.language
        );
    },
    DB_SET_TMDB_METADATA: ({ db, message }) => {
        const payload = message.payload as {
            entry: Parameters<typeof setTmdbMetadata>[1];
        };
        return setTmdbMetadata(db, payload.entry);
    },
    DB_GET_TMDB_CACHE_STATS: ({ db }) => getTmdbCacheStats(db),
    DB_CLEAR_TMDB_METADATA: ({ db }) => clearTmdbMetadata(db),
    DB_MATCH_TITLES: ({ db, message }) => {
        const payload = message.payload as {
            titles: string[];
            options?: CatalogTitleMatchOptions;
        };
        return matchLibraryTitles(db, payload.titles, payload.options);
    },
    DB_FIND_TITLE_SOURCES: ({ db, message }) => {
        const payload = message.payload as {
            request: FindTitleSourcesRequest;
        };
        return findTitleSources(db, payload.request);
    },
    DB_FIND_LIVE_CHANNEL_COPIES: ({ db, message }) => {
        const payload = message.payload as {
            request: LiveChannelCopiesRequest;
        };
        return findLiveChannelCopies(db, payload.request);
    },
    DB_GET_STREAM_PASSPORTS: ({ db, message }) => {
        const payload = message.payload as { keys: StreamPassportKey[] };
        return getStreamPassports(db, payload.keys);
    },
    DB_SAVE_STREAM_PASSPORT: ({ db, message }) => {
        const payload = message.payload as { update: StreamPassportUpdate };
        return saveStreamPassport(db, payload.update);
    },
    DB_GET_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as { matchKeys: string[] };
        return getVodSourcePin(db, payload.matchKeys);
    },
    DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearVodSourcePinsForPlaylist(db, payload.playlistId);
    },
    DB_LIST_VOD_SOURCE_PINS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return listVodSourcePinsForPlaylist(db, payload.playlistId);
    },
    DB_SET_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as {
            pin: VodSourcePin;
            retireKeys?: string[];
            aliasKeys?: string[];
        };
        return setVodSourcePin(
            db,
            payload.pin,
            payload.retireKeys ?? [],
            payload.aliasKeys ?? []
        );
    },
    DB_REPLACE_VOD_SOURCE_PINS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            pins: VodSourcePin[];
        };
        return replaceVodSourcePinsForPlaylist(
            db,
            payload.playlistId,
            payload.pins ?? []
        );
    },
    DB_CLEAR_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as { matchKeys: string[] };
        return clearVodSourcePin(db, payload.matchKeys);
    },
    DB_ADD_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
            backdropUrl?: string;
        };
        return addFavorite(db, payload.contentId, payload.playlistId, {
            backdropUrl: payload.backdropUrl,
        });
    },
    DB_REMOVE_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: XtreamFavoriteRemovalRef;
            playlistId: string;
        };
        return removeFavorite(db, payload.contentId, payload.playlistId);
    },
    DB_IS_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
        };
        return isFavorite(db, payload.contentId, payload.playlistId);
    },
    DB_GET_FAVORITES_FOR_BACKUP: ({ db, message }) => {
        const { playlistId } = message.payload as { playlistId: string };
        return getFavoritesForBackup(db, playlistId);
    },
    DB_GET_FAVORITES: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getFavorites(db, payload.playlistId);
    },
    DB_GET_GLOBAL_FAVORITES: ({ db }) => getGlobalFavorites(db),
    DB_GET_ALL_GLOBAL_FAVORITES: ({ db }) => getAllGlobalFavorites(db),
    DB_REORDER_GLOBAL_FAVORITES: ({ db, message }) => {
        const payload = message.payload as {
            updates: ElectronBridgeFavoriteReorderUpdate[];
        };
        return reorderGlobalFavorites(db, payload.updates);
    },
    DB_GET_RECENTLY_VIEWED: ({ db }) => getRecentlyViewed(db),
    DB_CLEAR_RECENTLY_VIEWED: ({ db }) => clearRecentlyViewed(db),
    DB_GET_RECENT_ITEMS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            all?: boolean;
        };
        return getRecentItems(db, payload.playlistId, payload.all === true);
    },
    DB_ADD_RECENT_ITEM: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number | ElectronBridgeXtreamDeferredLiveHistory;
            playlistId: string;
            backdropUrl?: string;
            viewedAt?: string;
        };
        if (typeof payload.contentId !== 'number')
            return deferLiveHistory(db, payload.playlistId, payload.contentId);
        return addRecentItem(db, payload.contentId, payload.playlistId, {
            backdropUrl: payload.backdropUrl,
            viewedAt: payload.viewedAt,
        });
    },
    DB_CLEAR_PLAYLIST_RECENT_ITEMS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearPlaylistRecentItems(db, payload.playlistId);
    },
    DB_REMOVE_RECENT_ITEM: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
        };
        return removeRecentItem(db, payload.contentId, payload.playlistId);
    },
    DB_REMOVE_RECENT_ITEMS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            items: ElectronBridgeRecentItemsBatchItem[];
        };
        return removeRecentItemsBatch(db, payload.items);
    },
    DB_SAVE_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            data: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
                seriesXtreamId?: number;
                seasonNumber?: number;
                episodeNumber?: number;
                positionSeconds: number;
                durationSeconds?: number;
                playlistType?:
                    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
            };
        };
        return savePlaybackPosition(db, payload.playlistId, payload.data);
    },
    DB_GET_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            contentXtreamId: number;
            contentType: 'vod' | 'episode';
        };
        return getPlaybackPosition(
            db,
            payload.playlistId,
            payload.contentXtreamId,
            payload.contentType
        );
    },
    DB_GET_SERIES_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            seriesXtreamId: number;
        };
        return getSeriesPlaybackPositions(
            db,
            payload.playlistId,
            payload.seriesXtreamId
        );
    },
    DB_GET_RECENT_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            limit?: number;
        };
        return getRecentPlaybackPositions(
            db,
            payload.playlistId,
            payload.limit
        );
    },
    DB_GET_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getAllPlaybackPositions(db, payload.playlistId);
    },
    DB_REPLACE_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: Parameters<typeof replaceAllPlaybackPositions>[2];
        };
        return replaceAllPlaybackPositions(
            db,
            payload.playlistId,
            payload.items
        );
    },
    DB_CLEAR_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearAllPlaybackPositions(db, payload.playlistId);
    },
    DB_CLEAR_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            contentXtreamId: number;
            contentType: 'vod' | 'episode';
        };
        return clearPlaybackPosition(
            db,
            payload.playlistId,
            payload.contentXtreamId,
            payload.contentType
        );
    },
    DB_SAVE_PLAYBACK_POSITIONS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
                seriesXtreamId?: number;
                seasonNumber?: number;
                episodeNumber?: number;
                positionSeconds: number;
                durationSeconds?: number;
                playlistType?:
                    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
            }[];
        };
        return savePlaybackPositionsBatch(
            db,
            payload.playlistId,
            payload.items
        );
    },
    DB_CLEAR_PLAYBACK_POSITIONS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
            }[];
        };
        return clearPlaybackPositionsBatch(
            db,
            payload.playlistId,
            payload.items
        );
    },
};
