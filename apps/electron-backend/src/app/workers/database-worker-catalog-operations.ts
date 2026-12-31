import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
/** Database worker operations: Local sync records, Xtream categories and content, EPG reads and search. */
import { historyLocalOperation } from '../database/operations/history-local.operations';
import type { HistoryLocalRequest } from '@iptvnator/shared/interfaces/history-sync';
import type { FavoriteLocalRequest } from '@iptvnator/shared/interfaces/favorites-sync';
import { favoriteLocalOperation } from '../database/operations/favorites-local.operations';
import type { ActivityLocalRequest } from '@iptvnator/shared/interfaces/activity-sync';
import { activityLocalOperation } from '../database/operations/activity-local.operations';
import {
    getWorkerSqlite,
    optimizeWorkerDatabase,
} from './database.worker-connection';
import type {
    CategorySearchPolicy,
    XtreamCategory,
    GlobalSearchPaginationOptions,
    ContentMetadataPatch,
} from '@iptvnator/shared/interfaces';
import {
    DB_OPERATION_NAMES,
    DB_OPERATION_PHASES,
} from './database-worker.types';
import { recoverRawCategoryIds } from '../database/operations/xtream-raw-category-evidence';
import {
    getAllCategories,
    getCategories,
    hasCategories,
    saveCategories,
    setCategoryLocks,
    updateCategoryVisibility,
} from '../database/operations/category.operations';
import {
    clearXtreamImportCache,
    contentRowsAsText,
    getContent,
    getContentHead,
    getContentByXtreamId,
    getGlobalRecentlyAdded,
    globalSearch,
    hasContent,
    saveContent,
    searchContent,
} from '../database/operations/content.operations';
import {
    searchEpgPrograms,
    type EpgSearchRequest,
} from '../database/operations/epg-search.operations';
import {
    getCurrentEpgPrograms,
    type EpgCurrentProgramsRequest,
} from '../database/operations/epg-current-programs.operations';
import {
    getOldestEpgProgramStarts,
    type EpgOldestProgramStartsRequest,
} from '../database/operations/epg-oldest-programs.operations';
import {
    findEpgAirings,
    type EpgAiringsWorkerRequest,
} from '../database/operations/epg-airings.operations';
import {
    findSportsGuide,
    type SportsGuideWorkerRequest,
} from '../database/operations/sports-guide.operations';
import { setContentMetadataIfMissing } from '../database/operations/content-metadata.operations';
import { createWorkerPerformancePhaseAdapter } from './worker-performance-phase';

import type { WorkerOperationTable } from './database-worker-operation-context';
import { libraryOperation } from '../database/operations/library.operations';
import type { LibraryRequest } from '@iptvnator/shared/interfaces';

export const CATALOG_OPERATIONS: WorkerOperationTable = {
    DB_HISTORY_LOCAL: ({ message }) =>
        historyLocalOperation(
            getWorkerSqlite(),
            message.payload as HistoryLocalRequest
        ),
    DB_FAVORITES_LOCAL: ({ message }) =>
        favoriteLocalOperation(
            getWorkerSqlite(),
            message.payload as FavoriteLocalRequest
        ),
    DB_LIBRARY: ({ message }) =>
        libraryOperation(getWorkerSqlite(), message.payload as LibraryRequest),
    DB_ACTIVITY_LOCAL: ({ message }) =>
        activityLocalOperation(
            getWorkerSqlite(),
            message.payload as ActivityLocalRequest
        ),
    DB_HAS_CATEGORIES: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
        };
        return hasCategories(db, payload.playlistId, payload.type);
    },
    DB_GET_CATEGORIES: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
            categorySelection?: CategorySelectionSnapshot;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return getCategories(
            db,
            payload.playlistId,
            payload.type,
            capturePhase,
            ...(payload.categorySelection === undefined
                ? []
                : [payload.categorySelection])
        );
    },
    DB_SAVE_CATEGORIES: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            categories: Array<{
                category_name: string;
                category_id: string | number;
            }>;
            type: 'live' | 'movies' | 'series';
            hiddenCategoryXtreamIds?: number[];
            lockedCategoryXtreamIds?: number[];
            retainedCategoryIds?: [number, number][];
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return saveCategories(
            db,
            payload.playlistId,
            payload.categories,
            payload.type,
            payload.hiddenCategoryXtreamIds,
            payload.lockedCategoryXtreamIds,
            capturePhase,
            payload.retainedCategoryIds
        );
    },
    DB_GET_ALL_CATEGORIES: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
        };
        return getAllCategories(db, payload.playlistId, payload.type);
    },
    DB_RECOVER_XTREAM_CATEGORY_IDS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
            categories: XtreamCategory[];
        };
        return recoverRawCategoryIds(
            db,
            payload.playlistId,
            payload.categories,
            payload.type
        );
    },
    DB_UPDATE_CATEGORY_VISIBILITY: ({ db, message }) => {
        const payload = message.payload as {
            categoryIds: number[];
            hidden: boolean;
            explicit?: boolean;
        };
        return updateCategoryVisibility(
            db,
            payload.categoryIds,
            payload.hidden,
            payload.explicit === true
        );
    },
    DB_SET_CATEGORY_LOCKS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movies' | 'series';
            lockedXtreamIds: number[];
        };
        return setCategoryLocks(
            db,
            payload.playlistId,
            payload.type,
            payload.lockedXtreamIds
        );
    },
    DB_HAS_CONTENT: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movie' | 'series';
        };
        return hasContent(db, payload.playlistId, payload.type);
    },
    DB_GET_CONTENT: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movie' | 'series';
            text?: boolean;
            categorySelection?: CategorySelectionSnapshot;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        const rows = getContent(
            db,
            payload.playlistId,
            payload.type,
            capturePhase,
            ...(payload.categorySelection === undefined
                ? []
                : [payload.categorySelection])
        );
        return payload.text === true ? rows.then(contentRowsAsText) : rows;
    },
    DB_GET_CONTENT_HEAD: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            type: string;
            limit: number;
            categorySelection?: CategorySelectionSnapshot;
        };
        return getContentHead(
            db,
            payload.playlistId,
            payload.type,
            payload.limit,
            ...(payload.categorySelection === undefined
                ? []
                : [payload.categorySelection])
        );
    },
    DB_GET_GLOBAL_RECENTLY_ADDED: ({ db, message }) => {
        const payload = message.payload as {
            kind?: 'all' | 'vod' | 'series';
            limit?: number;
            categoryPolicy?: CategorySearchPolicy;
            playlistType?:
                'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
        };
        return getGlobalRecentlyAdded(
            db,
            payload.kind,
            payload.limit,
            payload.playlistType,
            payload.categoryPolicy
        );
    },
    DB_SAVE_CONTENT: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
        track,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            streams: Array<Record<string, unknown>>;
            type: 'live' | 'movie' | 'series';
            operationId?: string;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return track(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.SAVE_CONTENT,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.PREPARING_CONTENT,
                    current: 0,
                    total: payload.streams.length,
                });

                const result = await saveContent(
                    db,
                    payload.playlistId,
                    payload.streams,
                    payload.type,
                    controller.control,
                    capturePhase
                );

                if (result.count > 0) {
                    optimizeWorkerDatabase?.();
                }

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.SAVING_CONTENT,
                    current: result.count,
                    total: result.count,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_CLEAR_XTREAM_IMPORT_CACHE: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            type: 'live' | 'movie' | 'series';
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return clearXtreamImportCache(
            db,
            payload.playlistId,
            payload.type,
            capturePhase
        );
    },
    DB_GET_CONTENT_BY_XTREAM_ID: ({ db, message }) => {
        const payload = message.payload as {
            xtreamId: number;
            playlistId: string;
            contentType?: 'live' | 'movie' | 'series';
            identity?: ContentMetadataPatch;
            categoryId?: number;
            excludeLocked?: boolean;
            fallbackToUniqueCategory?: boolean;
        };
        return getContentByXtreamId(
            db,
            payload.xtreamId,
            payload.playlistId,
            payload.contentType,
            payload.identity,
            payload.categoryId,
            payload.excludeLocked === true,
            payload.fallbackToUniqueCategory === true
        );
    },
    DB_SET_CONTENT_METADATA_IF_MISSING: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            patch?: ContentMetadataPatch;
        };
        return setContentMetadataIfMissing(
            db,
            payload.contentId,
            payload.patch
        );
    },
    DB_SEARCH_EPG_PROGRAMS: ({ message }) =>
        searchEpgPrograms(
            getWorkerSqlite(),
            message.payload as EpgSearchRequest
        ),
    DB_GET_CURRENT_EPG_PROGRAMS: ({ db, message }) =>
        getCurrentEpgPrograms(db, message.payload as EpgCurrentProgramsRequest),
    DB_GET_OLDEST_EPG_PROGRAM_STARTS: ({ message }) =>
        getOldestEpgProgramStarts(
            getWorkerSqlite(),
            message.payload as EpgOldestProgramStartsRequest
        ),
    DB_FIND_EPG_AIRINGS: ({ message }) =>
        findEpgAirings(
            getWorkerSqlite(),
            message.payload as EpgAiringsWorkerRequest
        ),
    DB_FIND_SPORTS_GUIDE: ({ message }) =>
        findSportsGuide(
            getWorkerSqlite(),
            message.payload as SportsGuideWorkerRequest
        ),
    DB_SEARCH_CONTENT: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            searchTerm: string;
            types: string[];
            excludeHidden?: boolean;
            categoryPolicy?: CategorySearchPolicy;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return searchContent(
            db,
            payload.playlistId,
            payload.searchTerm,
            payload.types,
            payload.excludeHidden,
            capturePhase,
            ...(payload.categoryPolicy === undefined
                ? []
                : [payload.categoryPolicy])
        );
    },
    DB_GLOBAL_SEARCH: ({ db, message }) => {
        const payload = message.payload as {
            searchTerm: string;
            types: string[];
            excludeHidden?: boolean;
            sources?: Array<'xtream' | 'm3u'>;
            options?: GlobalSearchPaginationOptions;
        };
        return globalSearch(
            db,
            payload.searchTerm,
            payload.types,
            payload.excludeHidden,
            payload.sources,
            payload.options
        );
    },
};
