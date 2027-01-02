import type { WorkerPerformanceCaptureResult } from './worker-performance-capture';
import type { DbWorkerSqlStatementsMessage } from './database-worker-sql-statement-count';

export const DB_WORKER_OPERATIONS = [
    'DB_ACTIVITY_LOCAL',
    'DB_FAVORITES_LOCAL',
    'DB_HISTORY_LOCAL',
    'DB_HAS_CATEGORIES',
    'DB_GET_CATEGORIES',
    'DB_SAVE_CATEGORIES',
    'DB_GET_ALL_CATEGORIES',
    'DB_RECOVER_XTREAM_CATEGORY_IDS',
    'DB_READ_STANDALONE_CATEGORY_SELECTION',
    'DB_UPDATE_CATEGORY_VISIBILITY',
    'DB_SET_CATEGORY_LOCKS',
    'DB_HAS_CONTENT',
    'DB_GET_CONTENT',
    'DB_GET_CONTENT_HEAD',
    'DB_LIBRARY',
    'DB_GET_GLOBAL_RECENTLY_ADDED',
    'DB_SAVE_CONTENT',
    'DB_CLEAR_XTREAM_IMPORT_CACHE',
    'DB_GET_CONTENT_BY_XTREAM_ID',
    'DB_SET_CONTENT_METADATA_IF_MISSING',
    'DB_SEARCH_CONTENT',
    'DB_SEARCH_EPG_PROGRAMS',
    'DB_GET_CURRENT_EPG_PROGRAMS',
    'DB_GET_OLDEST_EPG_PROGRAM_STARTS',
    'DB_FIND_EPG_AIRINGS',
    'DB_FIND_SPORTS_GUIDE',
    'DB_GLOBAL_SEARCH',
    'DB_CREATE_PLAYLIST',
    'DB_UPSERT_APP_PLAYLIST',
    'DB_MUTATE_M3U_FAVORITES',
    'DB_TOUCH_M3U_HISTORY',
    'DB_GET_M3U_DOCUMENT_META',
    'DB_SAVE_M3U_DOCUMENT_META',
    'DB_UPSERT_APP_PLAYLISTS',
    'DB_MIGRATE_APP_PLAYLISTS',
    'DB_GET_APP_PLAYLISTS',
    'DB_GET_STANDALONE_SOURCES',
    'DB_GET_APP_PLAYLIST_METAS',
    'DB_GET_APP_PLAYLIST',
    'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
    'DB_GET_M3U_FAVORITES_DOCUMENT',
    'DB_GET_PLAYLIST',
    'DB_UPDATE_PLAYLIST',
    'DB_SET_PLAYLIST_SERVER_TIMEZONE',
    'DB_DELETE_PLAYLIST',
    'DB_GET_APP_STATE',
    'DB_SET_APP_STATE',
    'DB_CHECK_XTREAM_CATALOG_CONNECTION',
    'DB_DELETE_ALL_PLAYLISTS',
    'DB_DELETE_XTREAM_CONTENT',
    'DB_RESTORE_XTREAM_USER_DATA',
    'DB_RESTORE_XTREAM_FAVORITES',
    'DB_ADD_FAVORITE',
    'DB_REMOVE_FAVORITE',
    'DB_IS_FAVORITE',
    'DB_GET_FAVORITES',
    'DB_GET_FAVORITES_FOR_BACKUP',
    'DB_GET_GLOBAL_FAVORITES',
    'DB_GET_ALL_GLOBAL_FAVORITES',
    'DB_REORDER_GLOBAL_FAVORITES',
    'DB_GET_RECENTLY_VIEWED',
    'DB_CLEAR_RECENTLY_VIEWED',
    'DB_GET_RECENT_ITEMS',
    'DB_ADD_RECENT_ITEM',
    'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    'DB_REMOVE_RECENT_ITEM',
    'DB_REMOVE_RECENT_ITEMS_BATCH',
    'DB_SAVE_PLAYBACK_POSITION',
    'DB_GET_PLAYBACK_POSITION',
    'DB_GET_SERIES_PLAYBACK_POSITIONS',
    'DB_GET_RECENT_PLAYBACK_POSITIONS',
    'DB_GET_ALL_PLAYBACK_POSITIONS',
    'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
    'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
    'DB_CLEAR_PLAYBACK_POSITION',
    'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    'DB_GET_TMDB_METADATA',
    'DB_SET_TMDB_METADATA',
    'DB_GET_TMDB_CACHE_STATS',
    'DB_CLEAR_TMDB_METADATA',
    'DB_GET_STORAGE_USAGE',
    'DB_COMPACT_DATABASE',
    'DB_MATCH_TITLES',
    'DB_FIND_TITLE_SOURCES',
    'DB_FIND_LIVE_CHANNEL_COPIES',
    'DB_GET_STREAM_PASSPORTS',
    'DB_SAVE_STREAM_PASSPORT',
    'DB_GET_VOD_SOURCE_PIN',
    'DB_LIST_VOD_SOURCE_PINS',
    'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
    'DB_SET_VOD_SOURCE_PIN',
    'DB_CLEAR_VOD_SOURCE_PIN',
    'DB_REPLACE_VOD_SOURCE_PINS',
    'DB_GET_STALKER_CATALOG_STATE',
    'DB_SAVE_STALKER_CATALOG_PAGE',
    'DB_CLEAR_STALKER_CATALOG',
    'DB_SEARCH_STALKER_CATALOG',
    'DB_GET_STALKER_CATALOG_GENRES',
    'DB_GET_STALKER_CATALOG_ITEM',
] as const;

export type DbWorkerOperation = (typeof DB_WORKER_OPERATIONS)[number];

export const DB_OPERATION_NAMES = {
    SAVE_CONTENT: 'save-content',
    DELETE_XTREAM_CONTENT: 'delete-xtream-content',
    RESTORE_XTREAM_USER_DATA: 'restore-xtream-user-data',
    DELETE_PLAYLIST: 'delete-playlist',
    DELETE_ALL_PLAYLISTS: 'delete-all-playlists',
} as const;

type DbOperationName =
    (typeof DB_OPERATION_NAMES)[keyof typeof DB_OPERATION_NAMES];

export const DB_OPERATION_PHASES = {
    PREPARING_CONTENT: 'preparing-content',
    SAVING_CONTENT: 'saving-content',
    COLLECTING_USER_DATA: 'collecting-user-data',
    DELETING_FAVORITES: 'deleting-favorites',
    DELETING_RECENTLY_VIEWED: 'deleting-recently-viewed',
    DELETING_PLAYBACK_POSITIONS: 'deleting-playback-positions',
    DELETING_DOWNLOADS: 'deleting-downloads',
    DELETING_CONTENT: 'deleting-content',
    DELETING_CATEGORIES: 'deleting-categories',
    DELETING_PLAYLIST: 'deleting-playlist',
    DELETING_PLAYLISTS: 'deleting-playlists',
    RESTORING_FAVORITES: 'restoring-favorites',
    RESTORING_RECENTLY_VIEWED: 'restoring-recently-viewed',
} as const;

type DbOperationStatus =
    'started' | 'progress' | 'completed' | 'cancelled' | 'error';

export interface DbOperationEvent {
    operationId?: string;
    operation: DbOperationName | string;
    playlistId?: string;
    status: DbOperationStatus;
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
}

interface SerializedWorkerError {
    name?: string;
    message: string;
    stack?: string;
}

export interface DbWorkerRequestMessage<TPayload = unknown> {
    type: 'request';
    requestId: string;
    operation: DbWorkerOperation;
    payload: TPayload;
}

interface DbWorkerCancelMessage {
    type: 'cancel';
    operationId: string;
}

/**
 * Main-process control message, not a renderer request: flips the worker's
 * parental lock filter. Ordered with the requests on the same port, so a
 * read posted after it observes the new state.
 */
interface DbWorkerParentalLockMessage {
    type: 'parental-lock';
    active: boolean;
}

/**
 * Main-process control message: `initDatabase()` left the title index build
 * to this worker (`content-title-fts-build.ts`). It runs in the background
 * between requests and answers nothing; a second message while it runs is
 * ignored.
 */
interface DbWorkerContentTitleFtsBuildMessage {
    type: 'content-title-fts-build';
}

/**
 * Sent once, after the client drained the requests it accepted: the worker
 * closes SQLite (checkpointing the WAL) and exits. The client terminates it
 * if it does not exit in time.
 */
interface DbWorkerCloseMessage {
    type: 'close';
}

interface DbWorkerReadyMessage {
    type: 'ready';
}

interface DbWorkerEventMessage {
    type: 'event';
    requestId: string;
    event: DbOperationEvent;
}

export interface DbWorkerPerformanceCancelReceivedMessage {
    type: 'performance-cancel-received';
    operationId: string;
    requestId: string;
    epochMs: number;
}

export interface DbWorkerResponseMessage<TResult = unknown> {
    type: 'response';
    requestId: string;
    success: boolean;
    result?: TResult;
    error?: SerializedWorkerError;
    performance?: WorkerPerformanceCaptureResult;
}

export type DbWorkerIncomingMessage =
    | DbWorkerRequestMessage
    | DbWorkerCancelMessage
    | DbWorkerParentalLockMessage
    | DbWorkerContentTitleFtsBuildMessage
    | DbWorkerCloseMessage;

export type DbWorkerMessage =
    | DbWorkerReadyMessage
    | DbWorkerEventMessage
    | DbWorkerPerformanceCancelReceivedMessage
    | DbWorkerSqlStatementsMessage
    | DbWorkerResponseMessage;

/**
 * Operations the read-only EPG workers accept, and the only ones they do:
 * their connection cannot write, and the writable worker never serves them.
 */
export const EPG_READ_WORKER_OPERATIONS: ReadonlySet<DbWorkerOperation> =
    new Set([
        'DB_SEARCH_EPG_PROGRAMS',
        'DB_GET_CURRENT_EPG_PROGRAMS',
        'DB_GET_OLDEST_EPG_PROGRAM_STARTS',
        'DB_FIND_EPG_AIRINGS',
        'DB_FIND_SPORTS_GUIDE',
    ]);

/**
 * Operations with no renderer channel of their own: main dispatches them from
 * another IPC handler (`GET_CURRENT_PROGRAMS_BATCH` resolves manual channel
 * mappings first, the `STORAGE_*` handlers add what lives outside the database),
 * so the preload bridge does not expose them.
 */
export const MAIN_DISPATCHED_DB_WORKER_OPERATIONS: readonly DbWorkerOperation[] =
    [
        'DB_GET_CURRENT_EPG_PROGRAMS',
        'DB_GET_OLDEST_EPG_PROGRAM_STARTS',
        'DB_FIND_EPG_AIRINGS',
        'DB_FIND_SPORTS_GUIDE',
        'DB_GET_STORAGE_USAGE',
        'DB_COMPACT_DATABASE',
    ];
