/**
 * Stalker catalog IPC event handlers: the local copy of a portal's movie
 * and series catalog.
 */

import type { StalkerCatalogPageWrite } from '@iptvnator/shared/interfaces';
import { handleBridgeWorkerRequest } from './worker-events.utils';

handleBridgeWorkerRequest(
    'DB_GET_STALKER_CATALOG_STATE',
    (playlistId: string) => ({ playlistId })
);

handleBridgeWorkerRequest(
    'DB_SAVE_STALKER_CATALOG_PAGE',
    (playlistId: string, page: StalkerCatalogPageWrite) => ({
        playlistId,
        page,
    })
);

handleBridgeWorkerRequest('DB_CLEAR_STALKER_CATALOG', (playlistId: string) => ({
    playlistId,
}));
