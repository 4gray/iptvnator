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

    switch (message.operation) {
        case 'DB_HISTORY_LOCAL':
            return historyLocalOperation(
                getWorkerSqlite(),
                message.payload as HistoryLocalRequest
            );
        case 'DB_FAVORITES_LOCAL':
            return favoriteLocalOperation(
                getWorkerSqlite(),
                message.payload as FavoriteLocalRequest
            );
        case 'DB_ACTIVITY_LOCAL':
            return activityLocalOperation(
                getWorkerSqlite(),
                message.payload as ActivityLocalRequest
            );

        case 'DB_HAS_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movies' | 'series';
            };
            return hasCategories(db, payload.playlistId, payload.type);
        }

        case 'DB_GET_CATEGORIES': {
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
        }

        case 'DB_SAVE_CATEGORIES': {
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
        }

        case 'DB_GET_ALL_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movies' | 'series';
            };
            return getAllCategories(db, payload.playlistId, payload.type);
        }

        case 'DB_UPDATE_CATEGORY_VISIBILITY': {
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
        }

        case 'DB_SET_CATEGORY_LOCKS': {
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
        }

        case 'DB_HAS_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
            };
            return hasContent(db, payload.playlistId, payload.type);
        }

        case 'DB_GET_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);
            return getContent(
                db,
                payload.playlistId,
                payload.type,
                capturePhase
            );
        }

        case 'DB_GET_GLOBAL_RECENTLY_ADDED': {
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
        }

        case 'DB_SAVE_CONTENT': {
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
        }

        case 'DB_CLEAR_XTREAM_IMPORT_CACHE': {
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
        }

        case 'DB_GET_CONTENT_BY_XTREAM_ID': {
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
        }

        case 'DB_SET_CONTENT_METADATA_IF_MISSING': {
            const payload = message.payload as {
                contentId: number;
                patch?: ContentMetadataPatch;
            };
            return setContentMetadataIfMissing(
                db,
                payload.contentId,
                payload.patch
            );
        }

        case 'DB_SEARCH_EPG_PROGRAMS':
            return searchEpgPrograms(
                getWorkerSqlite(),
                message.payload as EpgSearchRequest
            );

        case 'DB_GET_CURRENT_EPG_PROGRAMS':
            return getCurrentEpgPrograms(
                db,
                message.payload as EpgCurrentProgramsRequest
            );

        case 'DB_SEARCH_CONTENT': {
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
        }

        case 'DB_GLOBAL_SEARCH': {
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
        }

        case 'DB_CREATE_PLAYLIST': {
            return createPlaylist(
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
            );
        }

        case 'DB_UPSERT_APP_PLAYLIST': {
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
        }

        case 'DB_MIGRATE_APP_PLAYLISTS': {
            const payload = message.payload as {
                playlists: Record<string, unknown>[];
                key?: string;
            };
            return migrateAppPlaylists(db, payload.playlists, payload.key);
        }

        case 'DB_UPSERT_APP_PLAYLISTS': {
            return upsertAppPlaylists(
                db,
                message.payload as Record<string, unknown>[]
            );
        }

        case 'DB_GET_APP_PLAYLISTS':
            return getAppPlaylists(db);

        case 'DB_GET_STANDALONE_SOURCES':
            return readStandaloneSources(Database);

        case 'DB_GET_APP_PLAYLIST_METAS':
            return getAppPlaylistMetas(db);

        case 'DB_GET_APP_PLAYLIST': {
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
        }

        case 'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS': {
            const payload = message.payload as { playlistId: string };
            return getAppPlaylistFavoriteChannels(db, payload.playlistId);
        }

        case 'DB_GET_PLAYLIST': {
            const payload = message.payload as { playlistId: string };
            return getPlaylist(db, payload.playlistId);
        }

        case 'DB_SET_PLAYLIST_SERVER_TIMEZONE': {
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
        }

        case 'DB_UPDATE_PLAYLIST': {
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
        }

        case 'DB_DELETE_PLAYLIST': {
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
        }

        case 'DB_GET_APP_STATE': {
            const payload = message.payload as { key: string };
            return getAppState(db, payload.key);
        }

        case 'DB_CHECK_XTREAM_CATALOG_CONNECTION': {
            const payload = message.payload as {
                condition: XtreamCatalogStateCondition;
            };
            return checkXtreamCatalogConnection(db, payload.condition);
        }

        case 'DB_SET_APP_STATE': {
            const payload = message.payload as {
                key: string;
                value: string;
                condition?: XtreamCatalogStateCondition;
            };
            return setAppState(
                db,
                payload.key,
                payload.value,
                payload.condition
            );
        }

        case 'DB_GET_TMDB_METADATA': {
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
        }

        case 'DB_SET_TMDB_METADATA': {
            const payload = message.payload as {
                entry: Parameters<typeof setTmdbMetadata>[1];
            };
            return setTmdbMetadata(db, payload.entry);
        }

        case 'DB_GET_TMDB_CACHE_STATS':
            return getTmdbCacheStats(db);

        case 'DB_CLEAR_TMDB_METADATA':
            return clearTmdbMetadata(db);

        case 'DB_MATCH_TITLES': {
            const payload = message.payload as { titles: string[] };
            return matchTitles(db, payload.titles);
        }

        case 'DB_FIND_TITLE_SOURCES': {
            const payload = message.payload as {
                request: FindTitleSourcesRequest;
            };
            return findTitleSources(db, payload.request);
        }

        case 'DB_GET_VOD_SOURCE_PIN': {
            const payload = message.payload as { matchKeys: string[] };
            return getVodSourcePin(db, payload.matchKeys);
        }

        case 'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST': {
            const payload = message.payload as { playlistId: string };
            return clearVodSourcePinsForPlaylist(db, payload.playlistId);
        }

        case 'DB_LIST_VOD_SOURCE_PINS': {
            const payload = message.payload as { playlistId: string };
            return listVodSourcePinsForPlaylist(db, payload.playlistId);
        }

        case 'DB_SET_VOD_SOURCE_PIN': {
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
        }

        case 'DB_REPLACE_VOD_SOURCE_PINS': {
            const payload = message.payload as {
                playlistId: string;
                pins: VodSourcePin[];
            };
            return replaceVodSourcePinsForPlaylist(
                db,
                payload.playlistId,
                payload.pins ?? []
            );
        }

        case 'DB_CLEAR_VOD_SOURCE_PIN': {
            const payload = message.payload as { matchKeys: string[] };
            return clearVodSourcePin(db, payload.matchKeys);
        }

        case 'DB_DELETE_ALL_PLAYLISTS': {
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

                    const result = await deleteAllPlaylists(
                        db,
                        controller.control
                    );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.DELETING_PLAYLISTS,
                        current: 6,
                        total: 6,
                    });

                    return result;
                }
            );
        }

        case 'DB_DELETE_XTREAM_CONTENT': {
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
        }

        case 'DB_RESTORE_XTREAM_USER_DATA': {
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
                        payload.favorites.length +
                        payload.recentlyViewed.length;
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
        }

        case 'DB_RESTORE_XTREAM_FAVORITES': {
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
        }
        case 'DB_ADD_FAVORITE': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
                backdropUrl?: string;
            };
            return addFavorite(db, payload.contentId, payload.playlistId, {
                backdropUrl: payload.backdropUrl,
            });
        }

        case 'DB_REMOVE_FAVORITE': {
            const payload = message.payload as {
                contentId: XtreamFavoriteRemovalRef;
                playlistId: string;
            };
            return removeFavorite(db, payload.contentId, payload.playlistId);
        }

        case 'DB_IS_FAVORITE': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
            };
            return isFavorite(db, payload.contentId, payload.playlistId);
        }

        case 'DB_GET_FAVORITES_FOR_BACKUP': {
            const { playlistId } = message.payload as { playlistId: string };
            return getFavoritesForBackup(db, playlistId);
        }
        case 'DB_GET_FAVORITES': {
            const payload = message.payload as { playlistId: string };
            return getFavorites(db, payload.playlistId);
        }

        case 'DB_GET_GLOBAL_FAVORITES':
            return getGlobalFavorites(db);

        case 'DB_GET_ALL_GLOBAL_FAVORITES':
            return getAllGlobalFavorites(db);

        case 'DB_REORDER_GLOBAL_FAVORITES': {
            const payload = message.payload as {
                updates: ElectronBridgeFavoriteReorderUpdate[];
            };
            return reorderGlobalFavorites(db, payload.updates);
        }

        case 'DB_GET_RECENTLY_VIEWED':
            return getRecentlyViewed(db);

        case 'DB_CLEAR_RECENTLY_VIEWED':
            return clearRecentlyViewed(db);

        case 'DB_GET_RECENT_ITEMS': {
            const payload = message.payload as {
                playlistId: string;
                all?: boolean;
            };
            return getRecentItems(db, payload.playlistId, payload.all === true);
        }

        case 'DB_ADD_RECENT_ITEM': {
            const payload = message.payload as {
                contentId: number | ElectronBridgeXtreamDeferredLiveHistory;
                playlistId: string;
                backdropUrl?: string;
                viewedAt?: string;
            };
            if (typeof payload.contentId !== 'number')
                return deferLiveHistory(
                    db,
                    payload.playlistId,
                    payload.contentId
                );
            return addRecentItem(db, payload.contentId, payload.playlistId, {
                backdropUrl: payload.backdropUrl,
                viewedAt: payload.viewedAt,
            });
        }

        case 'DB_CLEAR_PLAYLIST_RECENT_ITEMS': {
            const payload = message.payload as { playlistId: string };
            return clearPlaylistRecentItems(db, payload.playlistId);
        }

        case 'DB_REMOVE_RECENT_ITEM': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
            };
            return removeRecentItem(db, payload.contentId, payload.playlistId);
        }

        case 'DB_REMOVE_RECENT_ITEMS_BATCH': {
            const payload = message.payload as {
                items: ElectronBridgeRecentItemsBatchItem[];
            };
            return removeRecentItemsBatch(db, payload.items);
        }

        case 'DB_SAVE_PLAYBACK_POSITION': {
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
                        | 'xtream'
                        | 'stalker'
                        | 'm3u-file'
                        | 'm3u-text'
                        | 'm3u-url';
                };
            };
            return savePlaybackPosition(db, payload.playlistId, payload.data);
        }

        case 'DB_GET_PLAYBACK_POSITION': {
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
        }

        case 'DB_GET_SERIES_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                seriesXtreamId: number;
            };
            return getSeriesPlaybackPositions(
                db,
                payload.playlistId,
                payload.seriesXtreamId
            );
        }

        case 'DB_GET_RECENT_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                limit?: number;
            };
            return getRecentPlaybackPositions(
                db,
                payload.playlistId,
                payload.limit
            );
        }

        case 'DB_GET_ALL_PLAYBACK_POSITIONS': {
            const payload = message.payload as { playlistId: string };
            return getAllPlaybackPositions(db, payload.playlistId);
        }

        case 'DB_REPLACE_ALL_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                items: Parameters<typeof replaceAllPlaybackPositions>[2];
            };
            return replaceAllPlaybackPositions(
                db,
                payload.playlistId,
                payload.items
            );
        }

        case 'DB_CLEAR_ALL_PLAYBACK_POSITIONS': {
            const payload = message.payload as { playlistId: string };
            return clearAllPlaybackPositions(db, payload.playlistId);
        }

        case 'DB_CLEAR_PLAYBACK_POSITION': {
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
        }

        case 'DB_SAVE_PLAYBACK_POSITIONS_BATCH': {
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
                        | 'xtream'
                        | 'stalker'
                        | 'm3u-file'
                        | 'm3u-text'
                        | 'm3u-url';
                }[];
            };
            return savePlaybackPositionsBatch(
                db,
                payload.playlistId,
                payload.items
            );
        }

        case 'DB_CLEAR_PLAYBACK_POSITIONS_BATCH': {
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
        }
    }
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
