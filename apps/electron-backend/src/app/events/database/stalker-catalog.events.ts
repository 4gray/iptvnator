/**
 * Stalker catalog IPC event handlers: the local copy of a portal's movie
 * and series catalog.
 */

import type {
    StalkerCatalogGenreQuery,
    StalkerCatalogPageWrite,
    StalkerCatalogSearchQuery,
    StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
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

handleBridgeWorkerRequest(
    'DB_SEARCH_STALKER_CATALOG',
    (playlistId: string, query: StalkerCatalogSearchQuery) => ({
        playlistId,
        query,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_STALKER_CATALOG_GENRES',
    (playlistId: string, query: StalkerCatalogGenreQuery) => ({
        playlistId,
        query,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_STALKER_CATALOG_ITEM',
    (playlistId: string, type: StalkerCatalogType, providerId: string) => ({
        playlistId,
        type,
        providerId,
    })
);
