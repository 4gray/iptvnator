import type { StalkerCatalogPageWrite } from '@iptvnator/shared/interfaces';
import {
    clearStalkerCatalog,
    getStalkerCatalogState,
    saveStalkerCatalogPage,
} from '../database/operations/stalker-catalog.operations';
import type { WorkerOperationTable } from './database-worker-operation-context';

/** Local copy of a Stalker catalog. */
export const STALKER_CATALOG_OPERATIONS: WorkerOperationTable = {
    DB_GET_STALKER_CATALOG_STATE: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getStalkerCatalogState(db, payload.playlistId);
    },
    DB_SAVE_STALKER_CATALOG_PAGE: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            page: StalkerCatalogPageWrite;
        };
        return saveStalkerCatalogPage(db, payload.playlistId, payload.page);
    },
    DB_CLEAR_STALKER_CATALOG: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearStalkerCatalog(db, payload.playlistId);
    },
};
