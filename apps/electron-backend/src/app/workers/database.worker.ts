import { historyLocalOperation } from '../database/operations/history-local.operations';
import type { HistoryLocalRequest } from '@iptvnator/shared/interfaces/history-sync';
import type { FavoriteLocalRequest } from '@iptvnator/shared/interfaces/favorites-sync';
import { favoriteLocalOperation } from '../database/operations/favorites-local.operations';
import type { ActivityLocalRequest } from '@iptvnator/shared/interfaces/activity-sync';
import { activityLocalOperation } from '../database/operations/activity-local.operations';
import {
    Database,
    closeWorkerDatabase,
    flushWorkerSqlStatementCount,
    getWorkerDatabase,
    getWorkerSqlite,
    isEpgSearchWorker,
    optimizeWorkerDatabase,
} from './database.worker-connection';
import { startContentTitleFtsBuild } from './content-title-fts-build';
import type {
    ElectronBridgeFavoriteReorderUpdate,
    ElectronBridgeRecentItemsBatchItem,
    ElectronBridgeXtreamDeferredLiveHistory,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
import { migrateAppPlaylists } from '../database/operations/playlist-migration.operations';
// After `database.worker-connection`, which makes better-sqlite3 resolvable.
import {
    executeM3uDocumentOperation,
    isM3uDocumentOperation,
} from './database-worker-m3u-document';
import { setM3uSearchIndexWorkListener } from '../database/operations/m3u-search-index-signal';
import { createM3uSearchIndexBuildScheduler } from './m3u-search-index-build';
import { readStandaloneSources } from '../database/operations/standalone-sources.operations';
import { parentPort, workerData } from 'worker_threads';
import type {
    ContentMetadataPatch,
    VodSourcePin,
    XtreamBackupFavoriteItem,
    XtreamBackupRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import type {
    DbOperationEvent,
    DbWorkerIncomingMessage,
    DbWorkerMessage,
    DbWorkerRequestMessage,
} from './database-worker.types';
import {
    DB_OPERATION_NAMES,
    DB_OPERATION_PHASES,
    EPG_READ_WORKER_OPERATIONS,
} from './database-worker.types';
import {
    getAllCategories,
    getCategories,
    hasCategories,
    saveCategories,
    setCategoryLocks,
    updateCategoryVisibility,
} from '../database/operations/category.operations';
import { setParentalLockActive } from '../database/parental-lock-state';
import {
    addFavorite,
    getAllGlobalFavorites,
    getFavorites,
    getFavoritesForBackup,
    getGlobalFavorites,
    isFavorite,
    removeFavorite,
    reorderGlobalFavorites,
} from '../database/operations/favorites.operations';
import {
    clearXtreamImportCache,
    getContent,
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
import { setContentMetadataIfMissing } from '../database/operations/content-metadata.operations';
import {
    clearAllPlaybackPositions,
    replaceAllPlaybackPositions,
    clearPlaybackPosition,
    clearPlaybackPositionsBatch,
    getAllPlaybackPositions,
    getPlaybackPosition,
    getRecentPlaybackPositions,
    getSeriesPlaybackPositions,
    savePlaybackPosition,
    savePlaybackPositionsBatch,
} from '../database/operations/playback-position.operations';
import {
    createPlaylist,
    deleteAllPlaylists,
    deletePlaylist,
    getAppPlaylist,
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getAppPlaylists,
    getAppState,
    getPlaylist,
    setAppState,
    type AppPlaylistGetPhaseCapture,
    type AppPlaylistUpsertPhaseCapture,
    updatePlaylist,
    upsertAppPlaylist,
    upsertAppPlaylists,
} from '../database/operations/playlist.operations';
import { setPlaylistServerTimezone } from '../database/operations/playlist-server-timezone.operations';
import { checkXtreamCatalogConnection } from '../database/operations/xtream-catalog-state';
import type {
    XtreamCatalogStateCondition,
    XtreamStartupRefreshCondition,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';
import {
    addRecentItem,
    clearPlaylistRecentItems,
    clearRecentlyViewed,
    deferLiveHistory,
    getRecentItems,
    getRecentlyViewed,
    removeRecentItem,
    removeRecentItemsBatch,
} from '../database/operations/recently-viewed.operations';
import { matchTitles } from '../database/operations/title-match.operations';
import {
    findTitleSources,
    type FindTitleSourcesRequest,
} from '../database/operations/title-sources.operations';
import {
    clearTmdbMetadata,
    getTmdbCacheStats,
    getTmdbMetadata,
    setTmdbMetadata,
} from '../database/operations/tmdb.operations';
import {
    compactDatabase,
    getDatabaseStorageUsage,
} from '../database/operations/storage-usage.operations';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import {
    clearVodSourcePin,
    getVodSourcePin,
    clearVodSourcePinsForPlaylist,
    replaceVodSourcePinsForPlaylist,
    listVodSourcePinsForPlaylist,
    setVodSourcePin,
} from '../database/operations/vod-source-pin.operations';
import {
    deleteXtreamContent,
    restoreXtreamUserData,
    restoreXtreamFavorites,
} from '../database/operations/xtream.operations';
import {
    armWorkerPerformanceCapture,
    executeWithWorkerPerformanceCapture,
    registerDatabaseWorkerPerformanceCapture,
    releaseDatabaseWorkerPerformanceCapture,
    stampWorkerPerformanceResponsePostedEpoch,
    startWorkerPerformanceCapture,
    type WorkerPerformanceCapture,
} from './worker-performance-capture';
import {
    captureWorkerPerformancePhase,
    captureWorkerPerformancePhaseAsync,
    createWorkerPerformancePhaseAdapter,
} from './worker-performance-phase';
import {
    handleDatabaseWorkerPostGcHeapRequest,
    isDatabaseWorkerPostGcHeapRequest,
} from './database-worker-post-gc-heap';
import { publishDatabaseWorkerCancelReceipt } from './database-worker-cancel-receipt';
import {
    createProgressEventThrottle,
    type ProgressEventThrottle,
} from './operation-progress-throttle';

const loggerLabel = '[DB Worker]';
// Seeded by the main process so a (re)started worker is locked before its
// first read; DB_SET_PARENTAL_LOCK_STATE updates it afterwards.
setParentalLockActive(
    (workerData as { parentalLockActive?: unknown } | undefined)
        ?.parentalLockActive === true
);
const batchDelayMs = Number.parseInt(
    process.env['IPTVNATOR_DB_WORKER_BATCH_DELAY_MS'] ?? '0',
    10
);
/**
 * Shortest gap between two progress events of one operation. Phase starts,
 * phase completions and terminal events are never held back; see
 * `operation-progress-throttle.ts`.
 */
const progressEventMinIntervalMs = 100;

type ActiveOperationState = {
    cancelled: boolean;
    performanceRequestId?: string;
};

type PreRegisteredActiveOperation = {
    operationId: string;
    state: ActiveOperationState;
};

type OperationController = {
    control: {
        checkpoint: () => Promise<void>;
        onProgress: (progress: {
            phase: string;
            current?: number;
            total?: number;
            increment?: number;
        }) => Promise<void>;
    };
    emitStarted: (event: Partial<DbOperationEvent> & { phase: string }) => void;
    emitCompleted: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitCancelled: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitError: (
        error: unknown,
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    cleanup: () => void;
};

const activeOperations = new Map<string, ActiveOperationState>();
const activePerformanceCaptures = new Set<WorkerPerformanceCapture>();

if (!parentPort) {
    throw new Error('Database worker must be started with a parent port');
}

function createAbortError(message: string): Error {
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function serializeError(error: unknown) {
    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            stack: error.stack,
        };
    }

    return {
        message: String(error),
    };
}

function postMessage(message: DbWorkerMessage): void {
    flushWorkerSqlStatementCount();
    parentPort?.postMessage(message);
}

function postEvent(requestId: string, event: DbOperationEvent): void {
    postMessage({
        type: 'event',
        requestId,
        event,
    });
}

async function pauseBetweenBatches(): Promise<void> {
    if (batchDelayMs <= 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return;
    }

    await new Promise((resolve) => setTimeout(resolve, batchDelayMs));
}

function createOperationController(
    config: {
        operationId?: string;
        operation: string;
        playlistId?: string;
        requestId: string;
        cancellable?: boolean;
    },
    preRegisteredState?: ActiveOperationState
): OperationController {
    const { operationId, operation, playlistId, requestId } = config;
    const cancellable = config.cancellable ?? true;
    const activeState =
        operationId && cancellable
            ? (preRegisteredState ?? { cancelled: false })
            : null;

    if (operationId && activeState) {
        activeOperations.set(operationId, activeState);
    }

    let lastEvent: Partial<DbOperationEvent> = {};
    const progressThrottle = createProgressEventThrottle({
        minIntervalMs: progressEventMinIntervalMs,
    });

    const send = (
        status: DbOperationEvent['status'],
        event: Partial<DbOperationEvent> = {}
    ): void => {
        const mergedEvent: DbOperationEvent = {
            operationId,
            operation,
            playlistId,
            status,
            phase: event.phase ?? lastEvent.phase,
            current: event.current ?? lastEvent.current,
            total: event.total ?? lastEvent.total,
            increment: event.increment,
            error: event.error,
        };

        lastEvent = {
            phase: mergedEvent.phase,
            current: mergedEvent.current,
            total: mergedEvent.total,
        };
        postEvent(requestId, mergedEvent);
    };

    const checkpoint = async (): Promise<void> => {
        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }

        await pauseBetweenBatches();

        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }
    };

    const sendProgress = (
        updates: ReturnType<ProgressEventThrottle['push']>
    ): void => {
        for (const update of updates) {
            send('progress', update);
        }
    };

    return {
        control: {
            checkpoint,
            onProgress: async (progress) => {
                sendProgress(progressThrottle.push(progress));
            },
        },
        emitStarted: (event) => {
            send('started', event);
        },
        emitCompleted: (event) => {
            sendProgress(progressThrottle.flush());
            send('completed', event);
        },
        emitCancelled: (event) => {
            sendProgress(progressThrottle.flush());
            send('cancelled', event);
        },
        emitError: (error, event) => {
            sendProgress(progressThrottle.flush());
            send('error', {
                ...event,
                error: error instanceof Error ? error.message : String(error),
            });
        },
        cleanup: () => {
            if (
                operationId &&
                activeOperations.get(operationId) === activeState
            ) {
                activeOperations.delete(operationId);
            }
        },
    };
}

async function executeTrackedOperation<TResult>(
    config: Parameters<typeof createOperationController>[0],
    handler: (controller: OperationController) => Promise<TResult>,
    preRegisteredState?: ActiveOperationState
): Promise<TResult> {
    const controller = createOperationController(config, preRegisteredState);

    try {
        return await handler(controller);
    } catch (error) {
        if (isAbortError(error)) {
            controller.emitCancelled();
        } else {
            controller.emitError(error);
        }
        throw error;
    } finally {
        controller.cleanup();
    }
}

function preRegisterCancellableOperation(
    message: DbWorkerRequestMessage
): PreRegisteredActiveOperation | null {
    switch (message.operation) {
        case 'DB_SAVE_CONTENT':
        case 'DB_DELETE_PLAYLIST':
        case 'DB_DELETE_XTREAM_CONTENT':
        case 'DB_RESTORE_XTREAM_USER_DATA':
            break;
        default:
            return null;
    }

    if (
        typeof message.payload !== 'object' ||
        message.payload === null ||
        Array.isArray(message.payload)
    ) {
        return null;
    }
    const operationId = (message.payload as Record<string, unknown>)[
        'operationId'
    ];
    if (typeof operationId !== 'string' || operationId.length === 0) {
        return null;
    }

    const state: ActiveOperationState = { cancelled: false };
    activeOperations.set(operationId, state);
    return { operationId, state };
}

function releasePreRegisteredOperation(
    operation: PreRegisteredActiveOperation | null
): void {
    if (
        operation &&
        activeOperations.get(operation.operationId) === operation.state
    ) {
        activeOperations.delete(operation.operationId);
    }
}

/** Disk usage and compaction work on the whole file, not on tables. */
const STORAGE_OPERATIONS: Partial<
    Record<
        DbWorkerRequestMessage['operation'],
        (
            sqlite: ReturnType<typeof getWorkerSqlite>,
            filePath: string
        ) => unknown
    >
> = {
    DB_GET_STORAGE_USAGE: getDatabaseStorageUsage,
    DB_COMPACT_DATABASE: compactDatabase,
};

async function executeWorkerRequest(
    message: DbWorkerRequestMessage,
    preRegisteredState?: ActiveOperationState,
    performanceCapture: WorkerPerformanceCapture | null = null
) {
    const storageOperation = STORAGE_OPERATIONS[message.operation];
    // The EPG search worker falls through to the wrong-worker guard.
    if (storageOperation && isEpgSearchWorker !== true) {
        await getWorkerDatabase();
        return storageOperation(getWorkerSqlite(), getIptvnatorDatabasePath());
    }
    return executeRequest(message, preRegisteredState, performanceCapture);
}

interface WorkerOperationContext {
    db: Awaited<ReturnType<typeof getWorkerDatabase>>;
    message: DbWorkerRequestMessage;
    preRegisteredState?: ActiveOperationState;
    performanceCapture: WorkerPerformanceCapture | null;
}

type WorkerOperationHandler = (context: WorkerOperationContext) => unknown;

/**
 * One handler per database operation. `executeRequest` only looks the
 * operation up, so adding an operation is one entry here.
 */
const WORKER_OPERATIONS: Partial<
    Record<DbWorkerRequestMessage['operation'], WorkerOperationHandler>
> = {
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
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return getCategories(
            db,
            payload.playlistId,
            payload.type,
            capturePhase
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
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return getContent(db, payload.playlistId, payload.type, capturePhase);
    },
    DB_GET_GLOBAL_RECENTLY_ADDED: ({ db, message }) => {
        const payload = message.payload as {
            kind?: 'all' | 'vod' | 'series';
            limit?: number;
            playlistType?:
                'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
        };
        return getGlobalRecentlyAdded(
            db,
            payload.kind,
            payload.limit,
            payload.playlistType
        );
    },
    DB_SAVE_CONTENT: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            streams: Array<Record<string, unknown>>;
            type: 'live' | 'movie' | 'series';
            operationId?: string;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return executeTrackedOperation(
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
    DB_SEARCH_CONTENT: ({ db, message, performanceCapture }) => {
        const payload = message.payload as {
            playlistId: string;
            searchTerm: string;
            types: string[];
            excludeHidden?: boolean;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);
        return searchContent(
            db,
            payload.playlistId,
            payload.searchTerm,
            payload.types,
            payload.excludeHidden,
            capturePhase
        );
    },
    DB_GLOBAL_SEARCH: ({ db, message }) => {
        const payload = message.payload as {
            searchTerm: string;
            types: string[];
            excludeHidden?: boolean;
            sources?: Array<'xtream' | 'm3u'>;
            options?: {
                limit?: number;
                offset?: number;
            };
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
    DB_CREATE_PLAYLIST: ({ db, message }) =>
        createPlaylist(
            db,
            message.payload as {
                id: string;
                name: string;
                serverUrl?: string;
                username?: string;
                password?: string;
                macAddress?: string;
                url?: string;
                type: string;
            }
        ),
    DB_UPSERT_APP_PLAYLIST: ({ db, message, performanceCapture }) => {
        const capturePhase: AppPlaylistUpsertPhaseCapture | undefined =
            performanceCapture
                ? {
                      captureAsync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhaseAsync(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                      captureSync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhase(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                  }
                : undefined;
        return upsertAppPlaylist(
            db,
            message.payload as Record<string, unknown>,
            capturePhase
        );
    },
    DB_MIGRATE_APP_PLAYLISTS: ({ db, message }) => {
        const payload = message.payload as {
            playlists: Record<string, unknown>[];
            key?: string;
        };
        return migrateAppPlaylists(db, payload.playlists, payload.key);
    },
    DB_UPSERT_APP_PLAYLISTS: ({ db, message }) =>
        upsertAppPlaylists(db, message.payload as Record<string, unknown>[]),
    DB_GET_APP_PLAYLISTS: ({ db }) => getAppPlaylists(db),
    DB_GET_STANDALONE_SOURCES: () => readStandaloneSources(Database),
    DB_GET_APP_PLAYLIST_METAS: ({ db }) => getAppPlaylistMetas(db),
    DB_GET_APP_PLAYLIST: ({ db, message, performanceCapture }) => {
        const payload = message.payload as { playlistId: string };
        const capturePhase: AppPlaylistGetPhaseCapture | undefined =
            performanceCapture
                ? {
                      captureAsync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhaseAsync(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                      captureSync: (phase, execute, metadata) =>
                          captureWorkerPerformancePhase(
                              performanceCapture,
                              phase,
                              execute,
                              metadata
                          ),
                  }
                : undefined;
        return getAppPlaylist(db, payload.playlistId, capturePhase);
    },
    DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getAppPlaylistFavoriteChannels(db, payload.playlistId);
    },
    DB_GET_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getPlaylist(db, payload.playlistId);
    },
    DB_SET_PLAYLIST_SERVER_TIMEZONE: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            connection: {
                serverUrl: string;
                username: string;
                password: string;
            };
            serverTimezone: string;
        };
        return setPlaylistServerTimezone(
            db,
            payload.playlistId,
            payload.connection,
            payload.serverTimezone
        );
    },
    DB_UPDATE_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            updates: {
                name?: string;
                username?: string;
                password?: string;
                serverUrl?: string;
                lastUpdated?: string;
                autoRefresh?: boolean;
                updateDate?: number;
            };
            condition?: XtreamStartupRefreshCondition;
        };
        return updatePlaylist(
            db,
            payload.playlistId,
            payload.updates,
            payload.condition
        );
    },
    DB_DELETE_PLAYLIST: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            operationId?: string;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return executeTrackedOperation(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_PLAYLIST,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.DELETING_CONTENT,
                    current: 0,
                });

                const result = await deletePlaylist(
                    db,
                    payload.playlistId,
                    controller.control,
                    capturePhase
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_PLAYLIST,
                    current: 1,
                    total: 1,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_GET_APP_STATE: ({ db, message }) => {
        const payload = message.payload as { key: string };
        return getAppState(db, payload.key);
    },
    DB_CHECK_XTREAM_CATALOG_CONNECTION: ({ db, message }) => {
        const payload = message.payload as {
            condition: XtreamCatalogStateCondition;
        };
        return checkXtreamCatalogConnection(db, payload.condition);
    },
    DB_SET_APP_STATE: ({ db, message }) => {
        const payload = message.payload as {
            key: string;
            value: string;
            condition?: XtreamCatalogStateCondition;
        };
        return setAppState(db, payload.key, payload.value, payload.condition);
    },
    DB_GET_TMDB_METADATA: ({ db, message }) => {
        const payload = message.payload as {
            mediaType: 'movie' | 'tv';
            lookupKey: string;
            language: string;
        };
        return getTmdbMetadata(
            db,
            payload.mediaType,
            payload.lookupKey,
            payload.language
        );
    },
    DB_SET_TMDB_METADATA: ({ db, message }) => {
        const payload = message.payload as {
            entry: Parameters<typeof setTmdbMetadata>[1];
        };
        return setTmdbMetadata(db, payload.entry);
    },
    DB_GET_TMDB_CACHE_STATS: ({ db }) => getTmdbCacheStats(db),
    DB_CLEAR_TMDB_METADATA: ({ db }) => clearTmdbMetadata(db),
    DB_MATCH_TITLES: ({ db, message }) => {
        const payload = message.payload as { titles: string[] };
        return matchTitles(db, payload.titles);
    },
    DB_FIND_TITLE_SOURCES: ({ db, message }) => {
        const payload = message.payload as {
            request: FindTitleSourcesRequest;
        };
        return findTitleSources(db, payload.request);
    },
    DB_GET_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as { matchKeys: string[] };
        return getVodSourcePin(db, payload.matchKeys);
    },
    DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearVodSourcePinsForPlaylist(db, payload.playlistId);
    },
    DB_LIST_VOD_SOURCE_PINS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return listVodSourcePinsForPlaylist(db, payload.playlistId);
    },
    DB_SET_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as {
            pin: VodSourcePin;
            retireKeys?: string[];
            aliasKeys?: string[];
        };
        return setVodSourcePin(
            db,
            payload.pin,
            payload.retireKeys ?? [],
            payload.aliasKeys ?? []
        );
    },
    DB_REPLACE_VOD_SOURCE_PINS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            pins: VodSourcePin[];
        };
        return replaceVodSourcePinsForPlaylist(
            db,
            payload.playlistId,
            payload.pins ?? []
        );
    },
    DB_CLEAR_VOD_SOURCE_PIN: ({ db, message }) => {
        const payload = message.payload as { matchKeys: string[] };
        return clearVodSourcePin(db, payload.matchKeys);
    },
    DB_DELETE_ALL_PLAYLISTS: ({ db, message }) => {
        const payload = message.payload as { operationId?: string };

        return executeTrackedOperation(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_ALL_PLAYLISTS,
                operationId: payload.operationId,
                cancellable: false,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.DELETING_FAVORITES,
                    current: 0,
                    total: 6,
                });

                const result = await deleteAllPlaylists(db, controller.control);

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_PLAYLISTS,
                    current: 6,
                    total: 6,
                });

                return result;
            }
        );
    },
    DB_DELETE_XTREAM_CONTENT: ({
        db,
        message,
        performanceCapture,
        preRegisteredState,
    }) => {
        const payload = message.payload as {
            playlistId: string;
            operationId?: string;
            contentTypes?: XtreamContentType[];
            startupCondition?: XtreamStartupRefreshCondition;
        };
        const capturePhase =
            createWorkerPerformancePhaseAdapter(performanceCapture);

        return executeTrackedOperation(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.DELETE_XTREAM_CONTENT,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.COLLECTING_USER_DATA,
                    current: 0,
                });

                const result = await deleteXtreamContent(
                    db,
                    payload.playlistId,
                    controller.control,
                    capturePhase,
                    payload.contentTypes,
                    payload.startupCondition
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.DELETING_CATEGORIES,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_RESTORE_XTREAM_USER_DATA: ({ db, message, preRegisteredState }) => {
        const payload = message.payload as {
            playlistId: string;
            favorites: XtreamBackupFavoriteItem[];
            recentlyViewed: XtreamBackupRecentlyViewedItem[];
            operationId?: string;
        };

        return executeTrackedOperation(
            {
                requestId: message.requestId,
                operation: DB_OPERATION_NAMES.RESTORE_XTREAM_USER_DATA,
                operationId: payload.operationId,
                playlistId: payload.playlistId,
            },
            async (controller) => {
                const totalItems =
                    payload.favorites.length + payload.recentlyViewed.length;
                controller.emitStarted({
                    phase: DB_OPERATION_PHASES.RESTORING_FAVORITES,
                    current: 0,
                    total: totalItems,
                });

                const result = await restoreXtreamUserData(
                    db,
                    payload.playlistId,
                    payload.favorites,
                    payload.recentlyViewed,
                    controller.control
                );

                controller.emitCompleted({
                    phase: DB_OPERATION_PHASES.RESTORING_RECENTLY_VIEWED,
                    current: totalItems,
                    total: totalItems,
                });

                return result;
            },
            preRegisteredState
        );
    },
    DB_RESTORE_XTREAM_FAVORITES: ({ db, message }) => {
        const { playlistId, favorites, restoreId } = message.payload as {
            playlistId: string;
            favorites: XtreamBackupFavoriteItem[];
            restoreId?: string;
        };
        return restoreXtreamFavorites(
            db,
            playlistId,
            favorites,
            undefined,
            restoreId
        );
    },
    DB_ADD_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
            backdropUrl?: string;
        };
        return addFavorite(db, payload.contentId, payload.playlistId, {
            backdropUrl: payload.backdropUrl,
        });
    },
    DB_REMOVE_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: XtreamFavoriteRemovalRef;
            playlistId: string;
        };
        return removeFavorite(db, payload.contentId, payload.playlistId);
    },
    DB_IS_FAVORITE: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
        };
        return isFavorite(db, payload.contentId, payload.playlistId);
    },
    DB_GET_FAVORITES_FOR_BACKUP: ({ db, message }) => {
        const { playlistId } = message.payload as { playlistId: string };
        return getFavoritesForBackup(db, playlistId);
    },
    DB_GET_FAVORITES: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getFavorites(db, payload.playlistId);
    },
    DB_GET_GLOBAL_FAVORITES: ({ db }) => getGlobalFavorites(db),
    DB_GET_ALL_GLOBAL_FAVORITES: ({ db }) => getAllGlobalFavorites(db),
    DB_REORDER_GLOBAL_FAVORITES: ({ db, message }) => {
        const payload = message.payload as {
            updates: ElectronBridgeFavoriteReorderUpdate[];
        };
        return reorderGlobalFavorites(db, payload.updates);
    },
    DB_GET_RECENTLY_VIEWED: ({ db }) => getRecentlyViewed(db),
    DB_CLEAR_RECENTLY_VIEWED: ({ db }) => clearRecentlyViewed(db),
    DB_GET_RECENT_ITEMS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            all?: boolean;
        };
        return getRecentItems(db, payload.playlistId, payload.all === true);
    },
    DB_ADD_RECENT_ITEM: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number | ElectronBridgeXtreamDeferredLiveHistory;
            playlistId: string;
            backdropUrl?: string;
            viewedAt?: string;
        };
        if (typeof payload.contentId !== 'number')
            return deferLiveHistory(db, payload.playlistId, payload.contentId);
        return addRecentItem(db, payload.contentId, payload.playlistId, {
            backdropUrl: payload.backdropUrl,
            viewedAt: payload.viewedAt,
        });
    },
    DB_CLEAR_PLAYLIST_RECENT_ITEMS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearPlaylistRecentItems(db, payload.playlistId);
    },
    DB_REMOVE_RECENT_ITEM: ({ db, message }) => {
        const payload = message.payload as {
            contentId: number;
            playlistId: string;
        };
        return removeRecentItem(db, payload.contentId, payload.playlistId);
    },
    DB_REMOVE_RECENT_ITEMS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            items: ElectronBridgeRecentItemsBatchItem[];
        };
        return removeRecentItemsBatch(db, payload.items);
    },
    DB_SAVE_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            data: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
                seriesXtreamId?: number;
                seasonNumber?: number;
                episodeNumber?: number;
                positionSeconds: number;
                durationSeconds?: number;
                playlistType?:
                    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
            };
        };
        return savePlaybackPosition(db, payload.playlistId, payload.data);
    },
    DB_GET_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            contentXtreamId: number;
            contentType: 'vod' | 'episode';
        };
        return getPlaybackPosition(
            db,
            payload.playlistId,
            payload.contentXtreamId,
            payload.contentType
        );
    },
    DB_GET_SERIES_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            seriesXtreamId: number;
        };
        return getSeriesPlaybackPositions(
            db,
            payload.playlistId,
            payload.seriesXtreamId
        );
    },
    DB_GET_RECENT_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            limit?: number;
        };
        return getRecentPlaybackPositions(
            db,
            payload.playlistId,
            payload.limit
        );
    },
    DB_GET_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return getAllPlaybackPositions(db, payload.playlistId);
    },
    DB_REPLACE_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: Parameters<typeof replaceAllPlaybackPositions>[2];
        };
        return replaceAllPlaybackPositions(
            db,
            payload.playlistId,
            payload.items
        );
    },
    DB_CLEAR_ALL_PLAYBACK_POSITIONS: ({ db, message }) => {
        const payload = message.payload as { playlistId: string };
        return clearAllPlaybackPositions(db, payload.playlistId);
    },
    DB_CLEAR_PLAYBACK_POSITION: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            contentXtreamId: number;
            contentType: 'vod' | 'episode';
        };
        return clearPlaybackPosition(
            db,
            payload.playlistId,
            payload.contentXtreamId,
            payload.contentType
        );
    },
    DB_SAVE_PLAYBACK_POSITIONS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
                seriesXtreamId?: number;
                seasonNumber?: number;
                episodeNumber?: number;
                positionSeconds: number;
                durationSeconds?: number;
                playlistType?:
                    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
            }[];
        };
        return savePlaybackPositionsBatch(
            db,
            payload.playlistId,
            payload.items
        );
    },
    DB_CLEAR_PLAYBACK_POSITIONS_BATCH: ({ db, message }) => {
        const payload = message.payload as {
            playlistId: string;
            items: {
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
            }[];
        };
        return clearPlaybackPositionsBatch(
            db,
            payload.playlistId,
            payload.items
        );
    },
};

async function executeRequest(
    message: DbWorkerRequestMessage,
    preRegisteredState?: ActiveOperationState,
    performanceCapture: WorkerPerformanceCapture | null = null
) {
    const isEpgRead = EPG_READ_WORKER_OPERATIONS.has(message.operation);
    if (isEpgRead !== (isEpgSearchWorker === true)) {
        throw new Error('Operation sent to the wrong SQLite worker');
    }

    const db = await getWorkerDatabase();

    if (isM3uDocumentOperation(message.operation)) {
        return executeM3uDocumentOperation(
            db,
            message.operation,
            message.payload
        );
    }

    // Own keys only, so an operation named like an Object method stays unknown.
    const handler = Object.prototype.hasOwnProperty.call(
        WORKER_OPERATIONS,
        message.operation
    )
        ? WORKER_OPERATIONS[message.operation]
        : undefined;
    return handler?.({
        db,
        message,
        preRegisteredState,
        performanceCapture,
    });
}

const m3uSearchIndexBuild = createM3uSearchIndexBuildScheduler({
    getSqlite: async () => {
        await getWorkerDatabase();
        return getWorkerSqlite();
    },
});
setM3uSearchIndexWorkListener(() => m3uSearchIndexBuild.schedule());

parentPort.on('message', async (message: DbWorkerIncomingMessage) => {
    if (isDatabaseWorkerPostGcHeapRequest(message)) {
        handleDatabaseWorkerPostGcHeapRequest(
            message,
            activePerformanceCaptures.size === 0
        );
        return;
    }

    if (message.type === 'parental-lock') {
        setParentalLockActive(message.active === true);
        return;
    }

    if (message.type === 'content-title-fts-build') {
        void startContentTitleFtsBuild({
            getSqlite: async () => {
                await getWorkerDatabase();
                return getWorkerSqlite();
            },
        });
        return;
    }

    if (message.type === 'close') {
        // The 'exit' hook below closes SQLite.
        process.exit(0);
    }

    if (message.type === 'cancel') {
        const activeOperation = activeOperations.get(message.operationId);
        if (activeOperation) {
            activeOperation.cancelled = true;
            if (activeOperation.performanceRequestId !== undefined) {
                publishDatabaseWorkerCancelReceipt(
                    message.operationId,
                    activeOperation.performanceRequestId,
                    postMessage
                );
            }
        }
        return;
    }

    const preRegisteredOperation = preRegisterCancellableOperation(message);
    let performanceCapture: WorkerPerformanceCapture | null = null;
    const execution = await (async () => {
        try {
            performanceCapture = startWorkerPerformanceCapture({
                requestId: message.requestId,
            });
            if (performanceCapture && preRegisteredOperation) {
                preRegisteredOperation.state.performanceRequestId =
                    message.requestId;
            }
            registerDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            await armWorkerPerformanceCapture(performanceCapture);
            return await executeWithWorkerPerformanceCapture(
                performanceCapture,
                () =>
                    executeWorkerRequest(
                        message,
                        preRegisteredOperation?.state,
                        performanceCapture
                    )
            );
        } finally {
            releaseDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            releasePreRegisteredOperation(preRegisteredOperation);
        }
    })();

    if (execution.success) {
        postMessage({
            type: 'response',
            requestId: message.requestId,
            success: true,
            result: execution.result,
            performance: stampWorkerPerformanceResponsePostedEpoch(
                performanceCapture,
                execution.performance
            ),
        });
    } else {
        console.error(
            loggerLabel,
            `Error handling ${message.operation}:`,
            execution.error
        );
        postMessage({
            type: 'response',
            requestId: message.requestId,
            success: false,
            error: serializeError(execution.error),
            performance: stampWorkerPerformanceResponsePostedEpoch(
                performanceCapture,
                execution.performance
            ),
        });
    }
});

process.on('exit', () => {
    closeWorkerDatabase();
});

postMessage({ type: 'ready' });
