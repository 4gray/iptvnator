import type {
    StalkerCatalogGenreQuery,
    StalkerCatalogPageWrite,
    StalkerCatalogSearchQuery,
    StalkerCatalogType,
} from '@iptvnator/shared/interfaces';
import { getStalkerCatalogItem } from '../database/operations/stalker-catalog-item.operations';
import {
    getStalkerCatalogGenres,
    searchStalkerCatalog,
} from '../database/operations/stalker-catalog-search.operations';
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
    DB_SEARCH_STALKER_CATALOG: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            query: StalkerCatalogSearchQuery;
        };
        return searchStalkerCatalog(db, payload.playlistId, payload.query);
    },
    DB_GET_STALKER_CATALOG_GENRES: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            query: StalkerCatalogGenreQuery;
        };
        return getStalkerCatalogGenres(db, payload.playlistId, payload.query);
    },
    DB_GET_STALKER_CATALOG_ITEM: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: StalkerCatalogType;
            providerId: string;
        };
        return getStalkerCatalogItem(
            db,
            payload.playlistId,
            payload.type,
            payload.providerId
        );
    },
};
