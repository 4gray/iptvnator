/**
 * Recently Viewed IPC event handlers
 * Operations for managing user's recently viewed content
 */

import type {
    ElectronBridgeRecentItemsBatchItem,
    ElectronBridgeXtreamDeferredLiveHistory,
} from '@iptvnator/shared/interfaces';
import {
    handleBridgeWorkerRequest,
    handleWorkerRequest,
} from './worker-events.utils';

// Persist the renderer's deferred history edits before the native write can
// acknowledge removals from a source without a recovery journal.
const flushDeferredHistory = (event: Electron.IpcMainInvokeEvent): void =>
    event.sender.session.flushStorageData();

handleBridgeWorkerRequest('DB_GET_RECENTLY_VIEWED', () => ({}));
handleBridgeWorkerRequest(
    'DB_CLEAR_RECENTLY_VIEWED',
    () => ({}),
    flushDeferredHistory
);

handleWorkerRequest(
    'DB_GET_RECENT_ITEMS',
    (playlistId: string, options?: { all?: boolean }) => ({
        playlistId,
        ...(options?.all === true ? { all: true } : {}),
    })
);

handleWorkerRequest(
    'DB_ADD_RECENT_ITEM',
    (
        contentId: number | ElectronBridgeXtreamDeferredLiveHistory,
        playlistId: string,
        backdropUrl?: string,
        viewedAt?: string
    ) => ({
        contentId,
        playlistId,
        backdropUrl,
        ...(viewedAt === undefined ? {} : { viewedAt }),
    })
);

handleBridgeWorkerRequest(
    'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    (playlistId: string) => ({
        playlistId,
    }),
    flushDeferredHistory
);

handleBridgeWorkerRequest(
    'DB_REMOVE_RECENT_ITEM',
    (contentId: number, playlistId: string) => ({
        contentId,
        playlistId,
    })
);

handleBridgeWorkerRequest(
    'DB_REMOVE_RECENT_ITEMS_BATCH',
    (items: ElectronBridgeRecentItemsBatchItem[]) => ({ items }),
    flushDeferredHistory
);
