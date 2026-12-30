/** Database worker operations: Playlists and app state, including the tracked delete and restore operations. */
import { Database, getWorkerSqlite } from './database.worker-connection';
import { migrateAppPlaylists } from '../database/operations/playlist-migration.operations';
// After `database.worker-connection`, which makes better-sqlite3 resolvable.
import { readMatchingStandaloneCategorySelection } from '../database/operations/standalone-category-selection';
import { queryStandaloneSources } from '../database/operations/standalone-sources.operations';
import type {
    XtreamBackupFavoriteItem,
    XtreamBackupRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import {
    DB_OPERATION_NAMES,
    DB_OPERATION_PHASES,
} from './database-worker.types';
import {
    createPlaylist,
    deleteAllPlaylists,
    deletePlaylist,
    getAppPlaylist,
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getAppPlaylists,
    getAppState,
    getPlaylist,
    setAppState,
    type AppPlaylistGetPhaseCapture,
    type AppPlaylistUpsertPhaseCapture,
    updatePlaylist,
    upsertAppPlaylists,
} from '../database/operations/playlist.operations';
import { upsertAppPlaylistWrite } from '../database/operations/playlist-text-write.operations';
import { getM3uFavoritesDocument } from '../database/operations/m3u-favorites-document.operations';
import { setPlaylistServerTimezone } from '../database/operations/playlist-server-timezone.operations';
import { getAppPlaylistSplit } from '../database/operations/playlist-split-read.operations';
import { checkXtreamCatalogConnection } from '../database/operations/xtream-catalog-state';
import type {
    XtreamCatalogStateCondition,
    XtreamStartupRefreshCondition,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';
import {
    deleteXtreamContent,
    restoreXtreamUserData,
    restoreXtreamFavorites,
} from '../database/operations/xtream.operations';
import {
    captureWorkerPerformancePhase,
    captureWorkerPerformancePhaseAsync,
    createWorkerPerformancePhaseAdapter,
} from './worker-performance-phase';

import type { WorkerOperationTable } from './database-worker-operation-context';

export const PLAYLIST_OPERATIONS: WorkerOperationTable = {
    DB_CREATE_PLAYLIST: ({ db, message }) =>
        createPlaylist(
            db,
            message.payload as {
                id: string;
                name: string;
                serverUrl?: string;
                username?: string;
                password?: string;
                macAddress?: string;
                url?: string;
                type: string;
            }
        ),
    DB_UPSERT_APP_PLAYLIST: ({ db, message, performanceCapture }) => {
        const capturePhase: AppPlaylistUpsertPhaseCapture | undefined =
            performanceCapture
                ? {
                      captureAsync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhaseAsync(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                      captureSync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhase(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                  }
                : undefined;
        return upsertAppPlaylistWrite(db, message.payload, capturePhase);
    },
    DB_MIGRATE_APP_PLAYLISTS: ({ db, message }) => {
        const payload = message.payload as {
            playlists: Record<string, unknown>[];
            key?: string;
        };
        return migrateAppPlaylists(db, payload.playlists, payload.key);
    },
    DB_UPSERT_APP_PLAYLISTS: ({ db, message }) =>
        upsertAppPlaylists(db, message.payload as Record<string, unknown>[]),
    DB_GET_APP_PLAYLISTS: ({ db }) => getAppPlaylists(db),
    DB_GET_STANDALONE_SOURCES: ({ message }) =>
        queryStandaloneSources(Database, message.payload),
    DB_READ_STANDALONE_CATEGORY_SELECTION: ({ message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
        };
        return readMatchingStandaloneCategorySelection(
            Database,
            getWorkerSqlite(),
            payload.playlistId,
            payload.type
        );
    },
    DB_GET_APP_PLAYLIST_METAS: ({ db }) => getAppPlaylistMetas(db),
    DB_GET_APP_PLAYLIST: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            split?: boolean;
        };
        const capturePhase: AppPlaylistGetPhaseCapture | undefined =
            performanceCapture
                ? {
                      captureAsync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhaseAsync(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                      captureSync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhase(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                  }
                : undefined;
        return payload.split === true
            ? getAppPlaylistSplit(db, payload.playlistId, capturePhase)
            : getAppPlaylist(db, payload.playlistId, capturePhase);
    },
    DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getAppPlaylistFavoriteChannels(db, payload.playlistId);
    },
    DB_GET_M3U_FAVORITES_DOCUMENT: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getM3uFavoritesDocument(db, payload.playlistId);
    },
    DB_GET_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getPlaylist(db, payload.playlistId);
    },
    DB_SET_PLAYLIST_SERVER_TIMEZONE: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            connection: {
                serverUrl: string;
                username: string;
                password: string;
            };
            serverTimezone: string;
        };
        return setPlaylistServerTimezone(
            db,
            payload.playlistId,
            payload.connection,
            payload.serverTimezone
        );
    },
    DB_UPDATE_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            updates: {
                name?: string;
                username?: string;
                password?: string;
                serverUrl?: string;
                lastUpdated?: string;
                autoRefresh?: boolean;
                updateDate?: number;
            };
            condition?: XtreamStartupRefreshCondition;
        };
        return updatePlaylist(
            db,
            payload.playlistId,
            payload.updates,
            payload.condition
        );
    },
    DB_DELETE_PLAYLIST: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
        track,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            operationId?: string;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return track(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_PLAYLIST,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.DELETING_CONTENT,
                    current: 0,
                });

                const result = await deletePlaylist(
                    db,
                    payload.playlistId,
                    controller.control,
                    capturePhase
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_PLAYLIST,
                    current: 1,
                    total: 1,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_GET_APP_STATE: ({ db, message }) => {
        const payload = message.payload as { key: string };
        return getAppState(db, payload.key);
    },
    DB_CHECK_XTREAM_CATALOG_CONNECTION: ({ db, message }) => {
        const payload = message.payload as {
            condition: XtreamCatalogStateCondition;
        };
        return checkXtreamCatalogConnection(db, payload.condition);
    },
    DB_SET_APP_STATE: ({ db, message }) => {
        const payload = message.payload as {
            key: string;
            value: string;
            condition?: XtreamCatalogStateCondition;
        };
        return setAppState(db, payload.key, payload.value, payload.condition);
    },
    DB_DELETE_ALL_PLAYLISTS: ({ db, message, track }) => {
        const payload = message.payload as { operationId?: string };

        return track(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_ALL_PLAYLISTS,
                operationId: payload.operationId,
                cancellable: false,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.DELETING_FAVORITES,
                    current: 0,
                    total: 6,
                });

                const result = await deleteAllPlaylists(db, controller.control);

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_PLAYLISTS,
                    current: 6,
                    total: 6,
                });

                return result;
            }
        );
    },
    DB_DELETE_XTREAM_CONTENT: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
        track,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            operationId?: string;
            contentTypes?: XtreamContentType[];
            startupCondition?: XtreamStartupRefreshCondition;
            retainRows?: boolean;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return track(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_XTREAM_CONTENT,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.COLLECTING_USER_DATA,
                    current: 0,
                });

                const result = await deleteXtreamContent(
                    db,
                    payload.playlistId,
                    controller.control,
                    capturePhase,
                    payload.contentTypes,
                    payload.startupCondition,
                    payload.retainRows === true
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_CATEGORIES,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_RESTORE_XTREAM_USER_DATA: ({
        db,
        message,
        preRegisteredState,
        track,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            favorites: XtreamBackupFavoriteItem[];
            recentlyViewed: XtreamBackupRecentlyViewedItem[];
            operationId?: string;
        };

        return track(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.RESTORE_XTREAM_USER_DATA,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                const totalItems =
                    payload.favorites.length + payload.recentlyViewed.length;
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.RESTORING_FAVORITES,
                    current: 0,
                    total: totalItems,
                });

                const result = await restoreXtreamUserData(
                    db,
                    payload.playlistId,
                    payload.favorites,
                    payload.recentlyViewed,
                    controller.control
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.RESTORING_RECENTLY_VIEWED,
                    current: totalItems,
                    total: totalItems,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_RESTORE_XTREAM_FAVORITES: ({ db, message }) => {
        const { playlistId, favorites, restoreId } = message.payload as {
            playlistId: string;
            favorites: XtreamBackupFavoriteItem[];
            restoreId?: string;
        };
        return restoreXtreamFavorites(
            db,
            playlistId,
            favorites,
            undefined,
            restoreId
        );
    },
};
