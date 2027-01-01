/**
 * Xtream-specific IPC event handlers
 * Operations for refreshing and managing Xtream playlist data
 */

import { ipcMain } from 'electron';
import { requestWorkerWithEvents } from './worker-events.utils';
import { createLogger } from '@iptvnator/shared/logging';
import { handleBridgeInvoke } from '../bridge-invoke-handler';

const logger = createLogger('Database');

ipcMain.handle(
    'DB_DELETE_XTREAM_CONTENT',
    async (
        event,
        playlistId: string,
        operationId?: string,
        contentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[],
        startupCondition?: import('@iptvnator/shared/interfaces').XtreamStartupRefreshCondition,
        retainRows?: boolean
    ) => {
        try {
            // Recovery is parked in DOM storage before this destructive IPC.
            // Flush Chromium's pending disk writes before native chunks commit.
            event.sender.session.flushStorageData();
            return await requestWorkerWithEvents(
                event,
                'DB_DELETE_XTREAM_CONTENT',
                {
                    playlistId,
                    operationId,
                    contentTypes,
                    ...(startupCondition === undefined
                        ? {}
                        : { startupCondition }),
                    ...(retainRows === true ? { retainRows } : {}),
                }
            );
        } catch (error) {
            logger.error('Error handling DB_DELETE_XTREAM_CONTENT:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'dbRestoreXtreamUserData',
    async (
        event,
        playlistId: string,
        favorites: unknown[],
        recentlyViewed: unknown[],
        operationId?: string
    ) => {
        try {
            return await requestWorkerWithEvents(
                event,
                'DB_RESTORE_XTREAM_USER_DATA',
                {
                    playlistId,
                    favorites,
                    recentlyViewed,
                    operationId,
                }
            );
        } catch (error) {
            logger.error('Error handling DB_RESTORE_XTREAM_USER_DATA:', error);
            throw error;
        }
    }
);
