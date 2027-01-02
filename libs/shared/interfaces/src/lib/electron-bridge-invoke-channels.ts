import { HOSTED_CLOUDFLARE_SETUP_CONTROL } from './cloudflare-setup.interface';
import type { ElectronBridgeApi } from './electron-api.interface';
import {
    HOSTED_CLOUDFLARE_CONTROL,
    HOSTED_DEVICE_CONTROL,
    HOSTED_SERVER_ACCESS_CODE,
    HOSTED_SERVER_CONTROL,
} from './hosted-server.interface';
import {
    ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
    ANNOUNCE_PLAYLIST_OPEN_LISTENER,
    APP_MENU_OPEN,
    APP_UPDATE_CHECK,
    APP_UPDATE_DOWNLOAD,
    APP_UPDATE_GET_RELEASE_NOTES,
    APP_UPDATE_GET_STATUS,
    APP_UPDATE_INSTALL,
    SOURCE_SYNC_CONFIGURE,
    SOURCE_SYNC_DISCONNECT,
    SOURCE_SYNC_DISCOVER,
    SOURCE_SYNC_FORGET,
    SOURCE_SYNC_LIBRARY,
    SOURCE_SYNC_LOCAL_SOURCES,
    SOURCE_SYNC_REQUEST,
    WINDOW_CANCEL_CLOSE,
    WINDOW_CLOSE,
    WINDOW_CONFIRM_CLOSE,
    WINDOW_GET_STATE,
    WINDOW_MINIMIZE,
    WINDOW_SET_CLOSE_GUARD,
    WINDOW_TOGGLE_FULLSCREEN,
    WINDOW_TOGGLE_MAXIMIZE,
} from './ipc-commands';
import { M3U_SOURCE_PROBE } from './source-health';

/**
 * Channel of every bridge method that forwards its arguments unchanged to
 * `ipcRenderer.invoke`. The preload builds those methods from this table
 * and the main process registers their handlers through it, so a method,
 * its channel and its argument/result types live in one place: a renamed
 * channel or a changed signature fails to compile on both sides.
 *
 * Methods that reshape their arguments (wrap them in an object, coerce a
 * flag, attach listeners) stay hand-written in the preload.
 */
export const ELECTRON_BRIDGE_INVOKE_CHANNELS = {
    historyLocalRequest: 'DB_HISTORY_LOCAL',
    favoritesLocalRequest: 'DB_FAVORITES_LOCAL',
    activityLocalRequest: 'DB_ACTIVITY_LOCAL',
    sourceSyncRequest: SOURCE_SYNC_REQUEST,
    hostedCloudflareSetupControl: HOSTED_CLOUDFLARE_SETUP_CONTROL,
    hostedCloudflareControl: HOSTED_CLOUDFLARE_CONTROL,
    hostedServerControl: HOSTED_SERVER_CONTROL,
    hostedServerAccessCode: HOSTED_SERVER_ACCESS_CODE,
    hostedDeviceControl: HOSTED_DEVICE_CONTROL,
    sourceSyncConfigure: SOURCE_SYNC_CONFIGURE,
    sourceSyncDisconnect: SOURCE_SYNC_DISCONNECT,
    sourceSyncDiscover: SOURCE_SYNC_DISCOVER,
    sourceSyncForget: SOURCE_SYNC_FORGET,
    sourceSyncLibrary: SOURCE_SYNC_LIBRARY,
    sourceSyncLocalSources: SOURCE_SYNC_LOCAL_SOURCES,
    getAppVersion: 'get-app-version',
    getAppUpdateStatus: APP_UPDATE_GET_STATUS,
    checkForAppUpdate: APP_UPDATE_CHECK,
    downloadAppUpdate: APP_UPDATE_DOWNLOAD,
    installAppUpdate: APP_UPDATE_INSTALL,
    getAppUpdateReleaseNotes: APP_UPDATE_GET_RELEASE_NOTES,
    showApplicationMenu: APP_MENU_OPEN,
    minimizeWindow: WINDOW_MINIMIZE,
    toggleMaximizeWindow: WINDOW_TOGGLE_MAXIMIZE,
    toggleFullScreenWindow: WINDOW_TOGGLE_FULLSCREEN,
    closeWindow: WINDOW_CLOSE,
    getWindowState: WINDOW_GET_STATE,
    setWindowCloseGuard: WINDOW_SET_CLOSE_GUARD,
    confirmWindowClose: WINDOW_CONFIRM_CLOSE,
    cancelWindowClose: WINDOW_CANCEL_CLOSE,
    fetchPlaylistByUrl: 'fetch-playlist-by-url',
    updatePlaylistFromFilePath: 'update-playlist-from-file-path',
    openPlaylistFromFile: 'open-playlist-from-file',
    announcePlaylistOpenListener: ANNOUNCE_PLAYLIST_OPEN_LISTENER,
    acknowledgePlaylistOpenRequest: ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
    saveFileDialog: 'save-file-dialog',
    writeFile: 'write-file',
    setEmbeddedMpvVideoFit: 'EMBEDDED_MPV_SET_VIDEO_FIT',
    autoUpdatePlaylists: 'AUTO_UPDATE',
    setEpgEnabled: 'EPG_SET_ENABLED',
    getEpgChannels: 'EPG_GET_CHANNELS',
    getEpgProgramsForChannels: 'EPG_GET_PROGRAMS_FOR_CHANNELS',
    getEpgProgramCoverage: 'EPG_GET_PROGRAM_COVERAGE',
    openEpgFileDialog: 'EPG_OPEN_FILE_DIALOG',
    clearEpgData: 'EPG_CLEAR_ALL',
    searchEpgPrograms: 'DB_SEARCH_EPG_PROGRAMS',
    setMpvPlayerPath: 'SET_MPV_PLAYER_PATH',
    getExternalPlayerAvailability: 'GET_EXTERNAL_PLAYER_AVAILABILITY',
    setVlcPlayerPath: 'SET_VLC_PLAYER_PATH',
    updateSettings: 'SETTINGS_UPDATE',
    getAiSettings: 'GET_AI_SETTINGS',
    cancelSourceProbe: 'SOURCE_HEALTH_CANCEL',
    probeM3uSource: M3U_SOURCE_PROBE,
    xtreamCancelSession: 'XTREAM_CANCEL_SESSION',
    dbCreatePlaylist: 'DB_CREATE_PLAYLIST',
    dbGetPlaylist: 'DB_GET_PLAYLIST',
    dbSetPlaylistServerTimezone: 'DB_SET_PLAYLIST_SERVER_TIMEZONE',
    dbMutateM3uFavorites: 'DB_MUTATE_M3U_FAVORITES',
    dbTouchM3uHistory: 'DB_TOUCH_M3U_HISTORY',
    dbGetM3uDocumentMeta: 'DB_GET_M3U_DOCUMENT_META',
    dbSaveM3uDocumentMeta: 'DB_SAVE_M3U_DOCUMENT_META',
    dbMigrateAppPlaylists: 'DB_MIGRATE_APP_PLAYLISTS',
    dbRecoverLegacyPlaylists: 'DB_RECOVER_LEGACY_PLAYLISTS',
    dbUpsertAppPlaylists: 'DB_UPSERT_APP_PLAYLISTS',
    dbGetAppPlaylists: 'DB_GET_APP_PLAYLISTS',
    dbGetAppPlaylistMetas: 'DB_GET_APP_PLAYLIST_METAS',
    dbGetAppPlaylistFavoriteChannels: 'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
    dbGetM3uFavoritesDocument: 'DB_GET_M3U_FAVORITES_DOCUMENT',
    dbDeletePlaylist: 'DB_DELETE_PLAYLIST',
    dbRestoreXtreamFavorites: 'DB_RESTORE_XTREAM_FAVORITES',
    dbRestoreXtreamUserData: 'DB_RESTORE_XTREAM_USER_DATA',
    dbHasCategories: 'DB_HAS_CATEGORIES',
    dbGetCategories: 'DB_GET_CATEGORIES',
    dbGetAllCategories: 'DB_GET_ALL_CATEGORIES',
    dbRecoverXtreamCategoryIds: 'DB_RECOVER_XTREAM_CATEGORY_IDS',
    dbReadStandaloneCategorySelection: 'DB_READ_STANDALONE_CATEGORY_SELECTION',
    dbSetCategoryLocks: 'DB_SET_CATEGORY_LOCKS',
    dbHasContent: 'DB_HAS_CONTENT',
    dbGetContent: 'DB_GET_CONTENT',
    dbGetContentHead: 'DB_GET_CONTENT_HEAD',
    dbLibrary: 'DB_LIBRARY',
    dbSaveContent: 'DB_SAVE_CONTENT',
    dbClearXtreamImportCache: 'DB_CLEAR_XTREAM_IMPORT_CACHE',
    dbSearchContent: 'DB_SEARCH_CONTENT',
    dbGetGlobalRecentlyAdded: 'DB_GET_GLOBAL_RECENTLY_ADDED',
    dbGetRecentlyViewed: 'DB_GET_RECENTLY_VIEWED',
    dbClearRecentlyViewed: 'DB_CLEAR_RECENTLY_VIEWED',
    dbAddFavorite: 'DB_ADD_FAVORITE',
    dbRemoveFavorite: 'DB_REMOVE_FAVORITE',
    dbIsFavorite: 'DB_IS_FAVORITE',
    dbGetFavoritesForBackup: 'DB_GET_FAVORITES_FOR_BACKUP',
    dbGetFavorites: 'DB_GET_FAVORITES',
    dbGetGlobalFavorites: 'DB_GET_GLOBAL_FAVORITES',
    dbGetAllGlobalFavorites: 'DB_GET_ALL_GLOBAL_FAVORITES',
    dbReorderGlobalFavorites: 'DB_REORDER_GLOBAL_FAVORITES',
    dbClearPlaylistRecentItems: 'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    dbRemoveRecentItem: 'DB_REMOVE_RECENT_ITEM',
    dbRemoveRecentItemsBatch: 'DB_REMOVE_RECENT_ITEMS_BATCH',
    dbSetContentMetadataIfMissing: 'DB_SET_CONTENT_METADATA_IF_MISSING',
    dbDeleteAllPlaylists: 'DB_DELETE_ALL_PLAYLISTS',
    dbCancelOperation: 'DB_CANCEL_OPERATION',
    dbGetAppState: 'DB_GET_APP_STATE',
    dbCheckXtreamCatalogConnection: 'DB_CHECK_XTREAM_CATALOG_CONNECTION',
    dbGetTmdbMetadata: 'DB_GET_TMDB_METADATA',
    dbSetTmdbMetadata: 'DB_SET_TMDB_METADATA',
    dbGetTmdbCacheStats: 'DB_GET_TMDB_CACHE_STATS',
    dbClearTmdbMetadata: 'DB_CLEAR_TMDB_METADATA',
    storageGetUsage: 'STORAGE_GET_USAGE',
    storageCompactDatabase: 'STORAGE_COMPACT_DATABASE',
    storageClearImageCache: 'STORAGE_CLEAR_IMAGE_CACHE',
    storageRevealDataDirectory: 'STORAGE_REVEAL_DATA_DIRECTORY',
    dbMatchTitles: 'DB_MATCH_TITLES',
    dbFindTitleSources: 'DB_FIND_TITLE_SOURCES',
    dbFindLiveChannelCopies: 'DB_FIND_LIVE_CHANNEL_COPIES',
    dbGetStreamPassports: 'DB_GET_STREAM_PASSPORTS',
    dbSaveStreamPassport: 'DB_SAVE_STREAM_PASSPORT',
    dbGetVodSourcePin: 'DB_GET_VOD_SOURCE_PIN',
    dbListVodSourcePins: 'DB_LIST_VOD_SOURCE_PINS',
    dbClearVodSourcePinsForPlaylist: 'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
    dbReplaceVodSourcePins: 'DB_REPLACE_VOD_SOURCE_PINS',
    dbClearVodSourcePin: 'DB_CLEAR_VOD_SOURCE_PIN',
    dbGetStalkerCatalogState: 'DB_GET_STALKER_CATALOG_STATE',
    dbSaveStalkerCatalogPage: 'DB_SAVE_STALKER_CATALOG_PAGE',
    dbClearStalkerCatalog: 'DB_CLEAR_STALKER_CATALOG',
    dbSearchStalkerCatalog: 'DB_SEARCH_STALKER_CATALOG',
    dbGetStalkerCatalogGenres: 'DB_GET_STALKER_CATALOG_GENRES',
    dbGetStalkerCatalogItem: 'DB_GET_STALKER_CATALOG_ITEM',
    dbSavePlaybackPosition: 'DB_SAVE_PLAYBACK_POSITION',
    dbGetPlaybackPosition: 'DB_GET_PLAYBACK_POSITION',
    dbGetSeriesPlaybackPositions: 'DB_GET_SERIES_PLAYBACK_POSITIONS',
    dbGetRecentPlaybackPositions: 'DB_GET_RECENT_PLAYBACK_POSITIONS',
    dbGetAllPlaybackPositions: 'DB_GET_ALL_PLAYBACK_POSITIONS',
    dbReplaceAllPlaybackPositions: 'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
    dbClearAllPlaybackPositions: 'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
    dbClearPlaybackPosition: 'DB_CLEAR_PLAYBACK_POSITION',
    dbSavePlaybackPositionsBatch: 'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    dbClearPlaybackPositionsBatch: 'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    getLocalIpAddresses: 'get-local-ip-addresses',
    downloadsStart: 'DOWNLOADS_START',
    downloadsCancel: 'DOWNLOADS_CANCEL',
    downloadsPause: 'DOWNLOADS_PAUSE',
    downloadsResume: 'DOWNLOADS_RESUME',
    downloadsRetry: 'DOWNLOADS_RETRY',
    downloadsRedownloadMissing: 'DOWNLOADS_REDOWNLOAD_MISSING',
    downloadsRemove: 'DOWNLOADS_REMOVE',
    downloadsDeleteWithFile: 'DOWNLOADS_DELETE_WITH_FILE',
    downloadsGetList: 'DOWNLOADS_GET_LIST',
    downloadsGet: 'DOWNLOADS_GET',
    downloadsUpdateMetadata: 'DOWNLOADS_UPDATE_METADATA',
    downloadsGetDefaultFolder: 'DOWNLOADS_GET_DEFAULT_FOLDER',
    downloadsSelectFolder: 'DOWNLOADS_SELECT_FOLDER',
    downloadsRevealFile: 'DOWNLOADS_REVEAL_FILE',
    downloadsPlayFile: 'DOWNLOADS_PLAY_FILE',
    downloadsClearCompleted: 'DOWNLOADS_CLEAR_COMPLETED',
    recordingsGetList: 'RECORDINGS_GET_LIST',
    recordingsGet: 'RECORDINGS_GET',
    recordingsStop: 'RECORDINGS_STOP',
    recordingsRemove: 'RECORDINGS_REMOVE',
    recordingsUpdatePrograms: 'RECORDINGS_UPDATE_PROGRAMS',
    recordingsRevealFile: 'RECORDINGS_REVEAL_FILE',
    recordingsPlayFile: 'RECORDINGS_PLAY_FILE',
} as const satisfies {
    readonly [M in keyof ElectronBridgeApi]?: string;
};

export type ElectronBridgeInvokeMethod =
    keyof typeof ELECTRON_BRIDGE_INVOKE_CHANNELS;

type BridgeFunction<M extends ElectronBridgeInvokeMethod> = Extract<
    NonNullable<ElectronBridgeApi[M]>,
    (...args: never[]) => unknown
>;

/** Renderer-side arguments of an invoke-forwarded bridge method. */
export type ElectronBridgeInvokeArgs<M extends ElectronBridgeInvokeMethod> =
    Parameters<BridgeFunction<M>>;

/** Resolved result of an invoke-forwarded bridge method. */
export type ElectronBridgeInvokeResult<M extends ElectronBridgeInvokeMethod> =
    Awaited<ReturnType<BridgeFunction<M>>>;

/**
 * The bridge method that owns `channel`, or `never` when the channel is not
 * invoke-forwarded (main-process helpers keyed by channel use this).
 */
export type ElectronBridgeInvokeMethodOfChannel<C extends string> = {
    [
        M in ElectronBridgeInvokeMethod
    ]: (typeof ELECTRON_BRIDGE_INVOKE_CHANNELS)[M] extends C ? M : never;
}[ElectronBridgeInvokeMethod];

/** The bridge methods built from `ELECTRON_BRIDGE_INVOKE_CHANNELS`. */
export type ElectronBridgeInvokeApi = Pick<
    ElectronBridgeApi,
    ElectronBridgeInvokeMethod
>;

/**
 * Builds the invoke-forwarded bridge methods. Arguments pass through
 * unchanged; the preload spreads the result into the exposed API.
 */
export function createElectronBridgeInvokers(
    invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
): ElectronBridgeInvokeApi {
    const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    for (const [method, channel] of Object.entries(
        ELECTRON_BRIDGE_INVOKE_CHANNELS
    )) {
        api[method] = (...args) => invoke(channel, ...args);
    }
    return api as unknown as ElectronBridgeInvokeApi;
}
