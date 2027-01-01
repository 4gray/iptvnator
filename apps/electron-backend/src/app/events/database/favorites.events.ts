import type { FavoriteLocalRequest } from '@iptvnator/shared/interfaces/favorites-sync';
import { readSourceServerConfig } from '../../services/source-server-config';
import type {
    ElectronBridgeFavoriteReorderUpdate,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
/**
 * Favorites IPC event handlers
 * Operations for managing user's favorite content
 */

import type { XtreamBackupFavoriteItem } from '@iptvnator/shared/interfaces';
import { handleBridgeWorkerRequest } from './worker-events.utils';

handleBridgeWorkerRequest(
    'DB_ADD_FAVORITE',
    (contentId: number, playlistId: string, backdropUrl?: string) => ({
        contentId,
        playlistId,
        backdropUrl,
    })
);

handleBridgeWorkerRequest(
    'DB_REMOVE_FAVORITE',
    (contentId: XtreamFavoriteRemovalRef, playlistId: string) => ({
        contentId,
        playlistId,
    })
);

handleBridgeWorkerRequest(
    'DB_IS_FAVORITE',
    (contentId: number, playlistId: string) => ({
        contentId,
        playlistId,
    })
);

handleBridgeWorkerRequest('DB_GET_FAVORITES', (playlistId: string) => ({
    playlistId,
}));

handleBridgeWorkerRequest('DB_GET_GLOBAL_FAVORITES', () => ({}));
handleBridgeWorkerRequest('DB_GET_ALL_GLOBAL_FAVORITES', () => ({}));

handleBridgeWorkerRequest(
    'DB_REORDER_GLOBAL_FAVORITES',
    (updates: ElectronBridgeFavoriteReorderUpdate[]) => ({
        updates,
    })
);

handleBridgeWorkerRequest(
    'DB_RESTORE_XTREAM_FAVORITES',
    (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ) => ({ playlistId, favorites, restoreId })
);

handleBridgeWorkerRequest(
    'DB_GET_FAVORITES_FOR_BACKUP',
    (playlistId: string) => ({
        playlistId,
    })
);

handleBridgeWorkerRequest(
    'DB_FAVORITES_LOCAL',
    (request: FavoriteLocalRequest) => {
        const selected = readSourceServerConfig();
        if (!selected || request?.instanceId !== selected.instanceId)
            throw new Error('Favorite profile mismatch');
        return request;
    }
);

handleBridgeWorkerRequest(
    'DB_HISTORY_LOCAL',
    (
        request: import('@iptvnator/shared/interfaces/history-sync').HistoryLocalRequest
    ) => {
        const selected = readSourceServerConfig();
        if (!selected || request?.instanceId !== selected.instanceId)
            throw new Error('History profile mismatch');
        return request;
    }
);
