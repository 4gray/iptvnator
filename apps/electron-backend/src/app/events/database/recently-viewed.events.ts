/**
 * Recently Viewed IPC event handlers
 * Operations for managing user's recently viewed content
 */

import type {
    ElectronBridgeRecentItemsBatchItem,
    ElectronBridgeXtreamDeferredLiveHistory,
} from '@iptvnator/shared/interfaces';
import { handleWorkerRequest } from './worker-events.utils';

// Persist the renderer's deferred history edits before the native write can
// acknowledge removals from a source without a recovery journal.
const flushDeferredHistory = (event: Electron.IpcMainInvokeEvent): void =>
    event.sender.session.flushStorageData();

handleWorkerRequest('DB_GET_RECENTLY_VIEWED', () => ({}));
handleWorkerRequest(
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

handleWorkerRequest(
    'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    (playlistId: string) => ({
        playlistId,
    }),
    flushDeferredHistory
);

handleWorkerRequest(
    'DB_REMOVE_RECENT_ITEM',
    (contentId: number, playlistId: string) => ({
        contentId,
        playlistId,
    })
);

handleWorkerRequest(
    'DB_REMOVE_RECENT_ITEMS_BATCH',
    (items: ElectronBridgeRecentItemsBatchItem[]) => ({ items }),
    flushDeferredHistory
);
