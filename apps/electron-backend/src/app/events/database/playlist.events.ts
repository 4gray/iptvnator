/**
 * Playlist IPC event handlers
 * CRUD operations for playlists
 */

import { ipcMain } from 'electron';
import { XTREAM_HISTORY_RECOVERY_PREFIX } from '@iptvnator/shared/interfaces';
import type {
    AppPlaylistSplitReadOptions,
    XtreamCatalogStateCondition,
    XtreamStartupRefreshCondition,
} from '@iptvnator/shared/interfaces';
import { recoverLegacyProfile } from '../../services/legacy-profile-recovery';
import { databaseWorkerClient } from '../../services/database-worker-client';
import {
    handleBridgeWorkerRequest,
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';
import { createLogger } from '@iptvnator/shared/logging';
import { handleBridgeInvoke } from '../bridge-invoke-handler';

const logger = createLogger('Database');

handleBridgeInvoke(ipcMain, 'dbRecoverLegacyPlaylists', () =>
    recoverLegacyProfile()
);
handleBridgeWorkerRequest('DB_MIGRATE_APP_PLAYLISTS', (playlists) => ({
    playlists,
}));
handleBridgeWorkerRequest(
    'DB_CREATE_PLAYLIST',
    (playlist: Record<string, unknown>) => playlist
);
handleWorkerRequest(
    'DB_UPSERT_APP_PLAYLIST',
    (playlist: Record<string, unknown>) => playlist
);
handleBridgeWorkerRequest('DB_UPSERT_APP_PLAYLISTS', (playlists) => playlists);
handleWorkerRequest(
    'DB_MUTATE_M3U_FAVORITES',
    (playlistId: string, mutation: unknown) => ({ playlistId, mutation })
);
handleWorkerRequest(
    'DB_TOUCH_M3U_HISTORY',
    (playlistId: string, item: unknown) => ({ playlistId, item })
);
handleWorkerRequest('DB_GET_M3U_DOCUMENT_META', (playlistId: string) => ({
    playlistId,
}));
handleWorkerRequest('DB_SAVE_M3U_DOCUMENT_META', (playlist: unknown) => ({
    playlist,
}));
handleBridgeWorkerRequest('DB_GET_APP_PLAYLISTS', () => ({}));
handleWorkerRequest('DB_GET_STANDALONE_SOURCES', (countOnly?: boolean) =>
    countOnly === true ? { countOnly: true } : {}
);
handleBridgeWorkerRequest('DB_GET_APP_PLAYLIST_METAS', () => ({}));
handleWorkerRequest(
    'DB_GET_APP_PLAYLIST',
    (playlistId: string, options?: Partial<AppPlaylistSplitReadOptions>) =>
        options?.split === true ? { playlistId, split: true } : { playlistId }
);
handleBridgeWorkerRequest(
    'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
    (playlistId: string) => ({
        playlistId,
    })
);
handleBridgeWorkerRequest(
    'DB_GET_M3U_FAVORITES_DOCUMENT',
    (playlistId: string) => ({ playlistId })
);
handleBridgeWorkerRequest('DB_GET_PLAYLIST', (playlistId: string) => ({
    playlistId,
}));
handleBridgeWorkerRequest(
    'DB_SET_PLAYLIST_SERVER_TIMEZONE',
    (
        playlistId: string,
        connection: { serverUrl: string; username: string; password: string },
        serverTimezone: string
    ) => ({ playlistId, connection, serverTimezone })
);
handleWorkerRequest(
    'DB_UPDATE_PLAYLIST',
    (
        playlistId: string,
        updates: {
            name?: string;
            username?: string;
            password?: string;
            userAgent?: string;
            serverUrl?: string;
            lastUpdated?: string;
            autoRefresh?: boolean;
            updateDate?: number;
        },
        condition?: XtreamStartupRefreshCondition
    ) => ({
        playlistId,
        updates,
        ...(condition === undefined ? {} : { condition }),
    })
);
handleBridgeWorkerRequest('DB_GET_APP_STATE', (key: string) => ({ key }));
handleBridgeWorkerRequest(
    'DB_CHECK_XTREAM_CATALOG_CONNECTION',
    (condition: XtreamCatalogStateCondition) => ({ condition })
);
handleWorkerRequest(
    'DB_SET_APP_STATE',
    (key: string, value: string, condition?: XtreamCatalogStateCondition) => ({
        key,
        value,
        ...(condition === undefined ? {} : { condition }),
    }),
    (event, key) => {
        // Persist prepared recovery before registering its native journal or
        // accepting metadata; early connection mismatches can clear retained
        // caches without entering the ordinary catalog-deletion IPC.
        // Also flush resolved archives before acknowledging native tombstones.
        if (key.startsWith(XTREAM_HISTORY_RECOVERY_PREFIX))
            event.sender.session.flushStorageData();
    }
);

handleBridgeInvoke(
    ipcMain,
    'dbDeletePlaylist',
    async (event, playlistId: string, operationId?: string) => {
        try {
            return await requestWorkerWithEvents(event, 'DB_DELETE_PLAYLIST', {
                playlistId,
                operationId,
            });
        } catch (error) {
            logger.error('Error handling DB_DELETE_PLAYLIST:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'dbDeleteAllPlaylists',
    async (event, operationId?: string) => {
        try {
            return await requestWorkerWithEvents(
                event,
                'DB_DELETE_ALL_PLAYLISTS',
                { operationId }
            );
        } catch (error) {
            logger.error('Error handling DB_DELETE_ALL_PLAYLISTS:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'dbCancelOperation',
    async (_event, operationId: string) => {
        try {
            return await databaseWorkerClient.cancel(operationId);
        } catch (error) {
            logger.error('Error handling DB_CANCEL_OPERATION:', error);
            throw error;
        }
    }
);
