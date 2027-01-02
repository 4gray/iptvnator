import { DbWorkerOperation } from '../../workers/database-worker.types';

type WorkerIpcContractCase = {
    operation: DbWorkerOperation;
    args: unknown[];
    payload: unknown;
    forwardsEvents?: boolean;
};

export const playlistId = 'playlist-1';
const categorySelection = {
    version: 1,
    address: {
        instanceId: 'instance',
        sourceId: playlistId,
        sourceIncarnation: 'incarnation',
        provider: 'xtream',
        section: 'live',
        scope: 'shared',
    },
    baseline: {
        revision: 1,
        defaultEnabled: false,
        choices: [{ categoryId: '123', enabled: true }],
    },
    overrides: null,
    etag: '"revision1"',
};
const categoryPolicy = {
    categorySelections: [categorySelection],
    categorySelectionLegacySources: [],
};
const m3uHistoryItem = {
    source: 'm3u',
    id: 'https://streams.example.test/a',
    url: 'https://streams.example.test/a',
    title: 'Synthetic Channel',
    category_id: 'live',
    added_at: '2026-06-21T10:00:00.000Z',
};
const startupCondition = {
    playlistId,
    serverUrl: 'https://provider.example.test',
    username: 'synthetic',
    password: 'synthetic',
    previousUpdateDate: 100,
};
export const operationId = 'operation-1';
const playlist = { id: playlistId, name: 'Playlist', type: 'xtream' };
const playlists = [playlist];
const playlistUpdates = { name: 'Updated playlist' };
const categories = [{ category_id: '10', category_name: 'Live' }];
export const streams = [{ stream_id: 42, name: 'Channel' }];
const favorites = [{ contentId: 1, playlistId }];
const recentlyViewed = [{ contentId: 2, playlistId }];
const categoryIds = [10, 11];
const reorderUpdates = [{ content_id: 12, position: 1 }];
const recentItemsBatch = [
    { contentId: 13, playlistId },
    { liveXtreamId: 42, playlistId },
];
const contentMetadataPatch = {
    backdropUrl: 'https://image.example/backdrop.jpg',
    tmdbId: 603,
    releaseYear: 1999,
    originalTitle: 'The Matrix',
};
const playbackData = {
    contentXtreamId: 42,
    contentType: 'vod',
    positionSeconds: 120,
};
const playbackBatchItems = [
    {
        contentXtreamId: 42,
        contentType: 'episode',
        seriesXtreamId: 88,
        seasonNumber: 1,
        episodeNumber: 3,
        positionSeconds: 1200,
        durationSeconds: 1200,
    },
];
const playbackClearBatchItems = [
    { contentXtreamId: 42, contentType: 'episode' },
];
const tmdbCacheEntry = {
    mediaType: 'movie',
    lookupKey: 'id:603',
    language: 'en-US',
    tmdbId: 603,
    payload: '{"id":603}',
};
const vodSourceRequest = {
    title: 'The Matrix',
    year: 1999,
};
const stalkerCatalogGenreQuery = {
    type: 'vod',
    term: '',
    listing: { categoryId: '7', sortBy: 'added' },
};
const stalkerCatalogPage = {
    type: 'vod',
    status: 'running',
    run: 1,
    nextPage: 2,
    total: 40,
    items: [
        {
            providerId: '7',
            title: 'Sample',
            categoryId: '3',
            added: null,
            payload: { id: '7' },
        },
    ],
};
const vodSourceMatchKeys = ['tmdb:603', 'title:the matrix:1999'];
const vodSourcePin = {
    matchKey: 'tmdb:603',
    playlistId,
    contentId: 42,
    portalType: 'xtream',
};

export const workerIpcContractCases: WorkerIpcContractCase[] = [
    {
        operation: 'DB_HISTORY_LOCAL',
        args: [{ instanceId: 'activity-test-instance', operation: 'read' }],
        payload: { instanceId: 'activity-test-instance', operation: 'read' },
    },
    {
        operation: 'DB_FAVORITES_LOCAL',
        args: [{ instanceId: 'activity-test-instance', operation: 'pending' }],
        payload: { instanceId: 'activity-test-instance', operation: 'pending' },
    },
    {
        operation: 'DB_ACTIVITY_LOCAL',
        args: [{ instanceId: 'activity-test-instance', operation: 'pending' }],
        payload: { instanceId: 'activity-test-instance', operation: 'pending' },
    },
    { operation: 'DB_GET_STANDALONE_SOURCES', args: [], payload: {} },
    {
        operation: 'DB_CREATE_PLAYLIST',
        args: [playlist],
        payload: playlist,
    },
    {
        operation: 'DB_MUTATE_M3U_FAVORITES',
        args: [
            playlistId,
            {
                kind: 'add',
                url: 'https://streams.example.test/a',
                channelId: 'legacy',
            },
        ],
        payload: {
            playlistId,
            mutation: {
                kind: 'add',
                url: 'https://streams.example.test/a',
                channelId: 'legacy',
            },
        },
    },
    {
        operation: 'DB_TOUCH_M3U_HISTORY',
        args: [playlistId, m3uHistoryItem],
        payload: { playlistId, item: m3uHistoryItem },
    },
    {
        operation: 'DB_GET_M3U_DOCUMENT_META',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_SAVE_M3U_DOCUMENT_META',
        args: [playlist],
        payload: { playlist },
    },
    {
        operation: 'DB_UPSERT_APP_PLAYLIST',
        args: [playlist],
        payload: playlist,
    },
    {
        operation: 'DB_MIGRATE_APP_PLAYLISTS',
        args: [playlists],
        payload: { playlists },
    },
    {
        operation: 'DB_UPSERT_APP_PLAYLISTS',
        args: [playlists],
        payload: playlists,
    },
    {
        operation: 'DB_GET_APP_PLAYLISTS',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_GET_APP_PLAYLIST_METAS',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_GET_APP_PLAYLIST',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        // The two-part read is the same operation with a flag.
        operation: 'DB_GET_APP_PLAYLIST',
        args: [playlistId, { split: true }],
        payload: { playlistId, split: true },
    },
    {
        operation: 'DB_GET_APP_PLAYLIST',
        args: [playlistId, { split: false }],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_M3U_FAVORITES_DOCUMENT',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_PLAYLIST',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_UPDATE_PLAYLIST',
        args: [playlistId, playlistUpdates],
        payload: { playlistId, updates: playlistUpdates },
    },
    {
        operation: 'DB_UPDATE_PLAYLIST',
        args: [
            playlistId,
            { updateDate: 42 },
            {
                playlistId,
                serverUrl: 'https://portal.example.test',
                username: 'synthetic-user',
                password: 'synthetic-password',
                previousUpdateDate: null,
            },
        ],
        payload: {
            playlistId,
            updates: { updateDate: 42 },
            condition: {
                playlistId,
                serverUrl: 'https://portal.example.test',
                username: 'synthetic-user',
                password: 'synthetic-password',
                previousUpdateDate: null,
            },
        },
    },
    {
        operation: 'DB_SET_PLAYLIST_SERVER_TIMEZONE',
        args: [
            playlistId,
            { serverUrl: 'http://panel.example', username: 'u', password: 'p' },
            'Europe/London',
        ],
        payload: {
            playlistId,
            connection: {
                serverUrl: 'http://panel.example',
                username: 'u',
                password: 'p',
            },
            serverTimezone: 'Europe/London',
        },
    },
    {
        operation: 'DB_GET_APP_STATE',
        args: ['workspace:last-route'],
        payload: { key: 'workspace:last-route' },
    },
    {
        operation: 'DB_CHECK_XTREAM_CATALOG_CONNECTION',
        args: [
            {
                playlistId: 'p',
                serverUrl: 'https://synthetic.invalid',
                username: 'u',
                password: 'p',
            },
        ],
        payload: {
            condition: {
                playlistId: 'p',
                serverUrl: 'https://synthetic.invalid',
                username: 'u',
                password: 'p',
            },
        },
    },
    {
        operation: 'DB_SET_APP_STATE',
        args: ['workspace:last-route', '/workspace'],
        payload: { key: 'workspace:last-route', value: '/workspace' },
    },
    {
        operation: 'DB_SET_APP_STATE',
        args: [
            'xtream-import-status:p:movie',
            'completed',
            {
                playlistId: 'p',
                serverUrl: 'https://synthetic.invalid',
                username: 'u',
                password: 'p',
            },
        ],
        payload: {
            key: 'xtream-import-status:p:movie',
            value: 'completed',
            condition: {
                playlistId: 'p',
                serverUrl: 'https://synthetic.invalid',
                username: 'u',
                password: 'p',
            },
        },
    },
    {
        operation: 'DB_HAS_CATEGORIES',
        args: [playlistId, 'live'],
        payload: { playlistId, type: 'live' },
    },
    {
        operation: 'DB_GET_CATEGORIES',
        args: [playlistId, 'live'],
        payload: { playlistId, type: 'live' },
    },
    {
        operation: 'DB_SAVE_CATEGORIES',
        args: [
            playlistId,
            categories,
            'live',
            categoryIds,
            categoryIds,
            [[17, 42]],
        ],
        payload: {
            playlistId,
            categories,
            type: 'live',
            hiddenCategoryXtreamIds: categoryIds,
            lockedCategoryXtreamIds: categoryIds,
            retainedCategoryIds: [[17, 42]],
        },
    },
    {
        operation: 'DB_RECOVER_XTREAM_CATEGORY_IDS',
        args: [playlistId, categories, 'live', 'activity-test-instance'],
        payload: { playlistId, categories, type: 'live' },
    },
    {
        operation: 'DB_READ_STANDALONE_CATEGORY_SELECTION',
        args: [playlistId, 'live', 'activity-test-instance', 'untrusted-path'],
        payload: { playlistId, type: 'live' },
    },
    {
        operation: 'DB_GET_ALL_CATEGORIES',
        args: [playlistId, 'live'],
        payload: { playlistId, type: 'live' },
    },
    {
        operation: 'DB_UPDATE_CATEGORY_VISIBILITY',
        args: [categoryIds, true],
        payload: { categoryIds, hidden: true },
    },
    {
        operation: 'DB_UPDATE_CATEGORY_VISIBILITY',
        args: [categoryIds, false, true],
        payload: { categoryIds, hidden: false, explicit: true },
    },
    {
        operation: 'DB_SET_CATEGORY_LOCKS',
        args: [playlistId, 'live', categoryIds],
        payload: { playlistId, type: 'live', lockedXtreamIds: categoryIds },
    },
    {
        operation: 'DB_HAS_CONTENT',
        args: [playlistId, 'movie'],
        payload: { playlistId, type: 'movie' },
    },
    {
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'movie'],
        payload: { playlistId, type: 'movie' },
    },
    {
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'movie', { text: true }],
        payload: { playlistId, type: 'movie', text: true },
    },
    {
        // Only the exact request asks the worker for text.
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'movie', { text: 'yes' }],
        payload: { playlistId, type: 'movie' },
    },
    {
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'live', categorySelection],
        payload: { playlistId, type: 'live', categorySelection },
    },
    {
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'live', { ...categorySelection, text: true }],
        payload: {
            playlistId,
            type: 'live',
            categorySelection: { ...categorySelection, text: true },
        },
    },
    {
        operation: 'DB_GET_CONTENT_HEAD',
        args: [playlistId, 'movie', 50, categorySelection],
        payload: { playlistId, type: 'movie', limit: 50, categorySelection },
    },
    {
        operation: 'DB_GET_CONTENT_HEAD',
        args: [playlistId, 'movie', 50],
        payload: { playlistId, type: 'movie', limit: 50 },
    },
    {
        operation: 'DB_LIBRARY',
        args: [{ action: 'sync', cursor: 0 }],
        payload: { action: 'sync', cursor: 0 },
    },
    {
        operation: 'DB_GET_GLOBAL_RECENTLY_ADDED',
        args: ['vod', 50, 'xtream'],
        payload: { kind: 'vod', limit: 50, playlistType: 'xtream' },
    },
    {
        operation: 'DB_GET_GLOBAL_RECENTLY_ADDED',
        args: ['all', 20, 'xtream', categoryPolicy],
        payload: {
            kind: 'all',
            limit: 20,
            playlistType: 'xtream',
            categoryPolicy,
        },
    },
    {
        operation: 'DB_SAVE_CONTENT',
        args: [playlistId, streams, 'movie', operationId],
        payload: { playlistId, streams, type: 'movie', operationId },
        forwardsEvents: true,
    },
    {
        operation: 'DB_CLEAR_XTREAM_IMPORT_CACHE',
        args: [playlistId, 'movie'],
        payload: { playlistId, type: 'movie' },
    },
    {
        operation: 'DB_GET_CONTENT_BY_XTREAM_ID',
        args: [42, playlistId, 'movie'],
        payload: { xtreamId: 42, playlistId, contentType: 'movie' },
    },
    {
        operation: 'DB_GET_CONTENT_BY_XTREAM_ID',
        args: [42, playlistId, 'movie', undefined, 8],
        payload: {
            xtreamId: 42,
            playlistId,
            contentType: 'movie',
            categoryId: 8,
        },
    },
    {
        operation: 'DB_GET_CONTENT_BY_XTREAM_ID',
        args: [42, playlistId, 'movie', { tmdbId: 100, releaseYear: 1995 }],
        payload: {
            xtreamId: 42,
            playlistId,
            contentType: 'movie',
            identity: { tmdbId: 100, releaseYear: 1995 },
        },
    },
    {
        operation: 'DB_GET_CONTENT_BY_XTREAM_ID',
        args: [42, playlistId, 'movie', undefined, undefined, true],
        payload: {
            xtreamId: 42,
            playlistId,
            contentType: 'movie',
            excludeLocked: true,
        },
    },
    {
        operation: 'DB_GET_CONTENT_BY_XTREAM_ID',
        args: [42, playlistId, 'live', undefined, 8, undefined, true],
        payload: {
            xtreamId: 42,
            playlistId,
            contentType: 'live',
            categoryId: 8,
            fallbackToUniqueCategory: true,
        },
    },
    {
        operation: 'DB_SET_CONTENT_METADATA_IF_MISSING',
        // Same object on both sides: the patch must cross the boundary
        // unreshaped, or the worker reads fields the caller never sent.
        args: [12, contentMetadataPatch],
        payload: { contentId: 12, patch: contentMetadataPatch },
    },
    {
        operation: 'DB_SEARCH_EPG_PROGRAMS',
        args: ['  news  ', 25],
        payload: { term: 'news', limit: 25 },
    },
    {
        operation: 'DB_GET_CATEGORIES',
        args: [playlistId, 'live', categorySelection],
        payload: { playlistId, type: 'live', categorySelection },
    },
    {
        operation: 'DB_GET_CONTENT',
        args: [playlistId, 'live', categorySelection],
        payload: { playlistId, type: 'live', categorySelection },
    },
    {
        operation: 'DB_SEARCH_CONTENT',
        args: [playlistId, 'news', ['live'], true, categoryPolicy],
        payload: {
            playlistId,
            searchTerm: 'news',
            types: ['live'],
            excludeHidden: true,
            categoryPolicy,
        },
    },
    {
        operation: 'DB_GLOBAL_SEARCH',
        args: [
            'news',
            ['live'],
            true,
            ['xtream'],
            { limit: 40, ...categoryPolicy },
        ],
        payload: {
            searchTerm: 'news',
            types: ['live'],
            excludeHidden: true,
            sources: ['xtream'],
            options: { limit: 40, ...categoryPolicy },
        },
    },
    {
        operation: 'DB_SEARCH_CONTENT',
        args: [playlistId, 'synthetic', ['movie']],
        payload: {
            playlistId,
            searchTerm: 'synthetic',
            types: ['movie'],
            excludeHidden: false,
        },
    },
    {
        operation: 'DB_SEARCH_CONTENT',
        args: [playlistId, 'matrix', ['movie'], true],
        payload: {
            playlistId,
            searchTerm: 'matrix',
            types: ['movie'],
            excludeHidden: true,
        },
    },
    {
        operation: 'DB_GLOBAL_SEARCH',
        args: ['matrix', ['movie'], true],
        payload: {
            searchTerm: 'matrix',
            types: ['movie'],
            excludeHidden: true,
        },
    },
    {
        operation: 'DB_DELETE_PLAYLIST',
        args: [playlistId, operationId],
        payload: { playlistId, operationId },
        forwardsEvents: true,
    },
    {
        operation: 'DB_DELETE_ALL_PLAYLISTS',
        args: [operationId],
        payload: { operationId },
        forwardsEvents: true,
    },
    {
        operation: 'DB_DELETE_XTREAM_CONTENT',
        args: [playlistId, operationId],
        payload: { playlistId, operationId },
        forwardsEvents: true,
    },
    {
        operation: 'DB_DELETE_XTREAM_CONTENT',
        args: [playlistId, operationId, ['live'], startupCondition],
        payload: {
            playlistId,
            operationId,
            contentTypes: ['live'],
            startupCondition,
        },
        forwardsEvents: true,
    },
    {
        operation: 'DB_DELETE_XTREAM_CONTENT',
        args: [playlistId, operationId, ['movie'], undefined, true],
        payload: {
            playlistId,
            operationId,
            contentTypes: ['movie'],
            retainRows: true,
        },
        forwardsEvents: true,
    },
    {
        operation: 'DB_RESTORE_XTREAM_USER_DATA',
        args: [playlistId, favorites, recentlyViewed, operationId],
        payload: { playlistId, favorites, recentlyViewed, operationId },
        forwardsEvents: true,
    },
    {
        operation: 'DB_RESTORE_XTREAM_FAVORITES',
        args: [playlistId, favorites, 'restore-1'],
        payload: { playlistId, favorites, restoreId: 'restore-1' },
    },
    {
        operation: 'DB_ADD_FAVORITE',
        args: [12, playlistId, 'https://image.example/backdrop.jpg'],
        payload: {
            contentId: 12,
            playlistId,
            backdropUrl: 'https://image.example/backdrop.jpg',
        },
    },
    {
        operation: 'DB_REMOVE_FAVORITE',
        args: [12, playlistId],
        payload: { contentId: 12, playlistId },
    },
    {
        operation: 'DB_IS_FAVORITE',
        args: [12, playlistId],
        payload: { contentId: 12, playlistId },
    },
    {
        operation: 'DB_GET_FAVORITES_FOR_BACKUP',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_FAVORITES',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_GLOBAL_FAVORITES',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_GET_ALL_GLOBAL_FAVORITES',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_REORDER_GLOBAL_FAVORITES',
        args: [reorderUpdates],
        payload: { updates: reorderUpdates },
    },
    {
        operation: 'DB_GET_RECENTLY_VIEWED',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_CLEAR_RECENTLY_VIEWED',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_GET_RECENT_ITEMS',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_GET_RECENT_ITEMS',
        args: [playlistId, { all: true }],
        payload: { playlistId, all: true },
    },
    {
        operation: 'DB_ADD_RECENT_ITEM',
        args: [13, playlistId, 'https://image.example/recent.jpg'],
        payload: {
            contentId: 13,
            playlistId,
            backdropUrl: 'https://image.example/recent.jpg',
        },
    },
    {
        operation: 'DB_ADD_RECENT_ITEM',
        args: [13, playlistId, undefined, '2026-01-01T00:00:00.123Z'],
        payload: {
            contentId: 13,
            playlistId,
            backdropUrl: undefined,
            viewedAt: '2026-01-01T00:00:00.123Z',
        },
    },
    {
        operation: 'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_ADD_RECENT_ITEM',
        args: [
            { xtreamId: 42, viewedAt: '2026-01-01T00:00:00.123Z' },
            playlistId,
        ],
        payload: {
            contentId: { xtreamId: 42, viewedAt: '2026-01-01T00:00:00.123Z' },
            playlistId,
            backdropUrl: undefined,
        },
    },
    {
        operation: 'DB_REMOVE_RECENT_ITEM',
        args: [13, playlistId],
        payload: { contentId: 13, playlistId },
    },
    {
        operation: 'DB_REMOVE_RECENT_ITEMS_BATCH',
        args: [recentItemsBatch],
        payload: { items: recentItemsBatch },
    },
    {
        operation: 'DB_SAVE_PLAYBACK_POSITION',
        args: [playlistId, playbackData],
        payload: { playlistId, data: playbackData },
    },
    {
        operation: 'DB_GET_PLAYBACK_POSITION',
        args: [playlistId, 42, 'vod'],
        payload: { playlistId, contentXtreamId: 42, contentType: 'vod' },
    },
    {
        operation: 'DB_GET_SERIES_PLAYBACK_POSITIONS',
        args: [playlistId, 88],
        payload: { playlistId, seriesXtreamId: 88 },
    },
    {
        operation: 'DB_GET_RECENT_PLAYBACK_POSITIONS',
        args: [playlistId, 20],
        payload: { playlistId, limit: 20 },
    },
    {
        operation: 'DB_GET_ALL_PLAYBACK_POSITIONS',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
        args: [playlistId],
        payload: { playlistId },
    },
    {
        operation: 'DB_CLEAR_PLAYBACK_POSITION',
        args: [playlistId, 42, 'vod'],
        payload: { playlistId, contentXtreamId: 42, contentType: 'vod' },
    },
    {
        operation: 'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
        args: [playlistId, playbackBatchItems],
        payload: { playlistId, items: playbackBatchItems },
    },
    {
        operation: 'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        args: [playlistId, playbackBatchItems],
        payload: { playlistId, items: playbackBatchItems },
    },
    {
        operation: 'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
        args: [playlistId, playbackClearBatchItems],
        payload: { playlistId, items: playbackClearBatchItems },
    },
    {
        operation: 'DB_GET_TMDB_METADATA',
        args: ['movie', 'id:603', 'en-US'],
        payload: { mediaType: 'movie', lookupKey: 'id:603', language: 'en-US' },
    },
    {
        operation: 'DB_SET_TMDB_METADATA',
        args: [tmdbCacheEntry],
        payload: { entry: tmdbCacheEntry },
    },
    {
        operation: 'DB_GET_TMDB_CACHE_STATS',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_CLEAR_TMDB_METADATA',
        args: [],
        payload: {},
    },
    {
        operation: 'DB_MATCH_TITLES',
        args: [['The Matrix', 'Inception']],
        payload: { titles: ['The Matrix', 'Inception'] },
    },
    {
        operation: 'DB_FIND_TITLE_SOURCES',
        args: [vodSourceRequest],
        payload: { request: vodSourceRequest },
    },
    {
        operation: 'DB_FIND_LIVE_CHANNEL_COPIES',
        args: [{ playlistId: 'playlist-1', xtreamId: 7 }],
        payload: { request: { playlistId: 'playlist-1', xtreamId: 7 } },
    },
    {
        operation: 'DB_GET_STREAM_PASSPORTS',
        args: [
            [{ playlistId: 'playlist-1', contentType: 'live', itemId: '7' }],
        ],
        payload: {
            keys: [
                { playlistId: 'playlist-1', contentType: 'live', itemId: '7' },
            ],
        },
    },
    {
        operation: 'DB_SAVE_STREAM_PASSPORT',
        args: [{ playlistId: 'playlist-1', contentType: 'live', itemId: '7' }],
        payload: {
            update: {
                playlistId: 'playlist-1',
                contentType: 'live',
                itemId: '7',
            },
        },
    },
    {
        operation: 'DB_GET_VOD_SOURCE_PIN',
        args: [vodSourceMatchKeys],
        payload: { matchKeys: vodSourceMatchKeys },
    },
    {
        operation: 'DB_LIST_VOD_SOURCE_PINS',
        args: ['playlist-1'],
        payload: { playlistId: 'playlist-1' },
    },
    {
        operation: 'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
        args: ['playlist-1'],
        payload: { playlistId: 'playlist-1' },
    },
    {
        operation: 'DB_SET_VOD_SOURCE_PIN',
        args: [vodSourcePin, ['title:dune:'], ['title:dune:2021']],
        payload: {
            pin: vodSourcePin,
            retireKeys: ['title:dune:'],
            aliasKeys: ['title:dune:2021'],
        },
    },
    {
        operation: 'DB_REPLACE_VOD_SOURCE_PINS',
        args: ['playlist-1', [vodSourcePin]],
        payload: { playlistId: 'playlist-1', pins: [vodSourcePin] },
    },
    {
        operation: 'DB_CLEAR_VOD_SOURCE_PIN',
        args: [vodSourceMatchKeys],
        payload: { matchKeys: vodSourceMatchKeys },
    },
    {
        operation: 'DB_GET_STALKER_CATALOG_STATE',
        args: ['playlist-1'],
        payload: { playlistId: 'playlist-1' },
    },
    {
        operation: 'DB_SAVE_STALKER_CATALOG_PAGE',
        args: ['playlist-1', stalkerCatalogPage],
        payload: { playlistId: 'playlist-1', page: stalkerCatalogPage },
    },
    {
        operation: 'DB_CLEAR_STALKER_CATALOG',
        args: ['playlist-1'],
        payload: { playlistId: 'playlist-1' },
    },
    {
        operation: 'DB_SEARCH_STALKER_CATALOG',
        args: ['playlist-1', { type: 'vod', term: 'matrix', page: 1 }],
        payload: {
            playlistId: 'playlist-1',
            query: { type: 'vod', term: 'matrix', page: 1 },
        },
    },
    {
        operation: 'DB_GET_STALKER_CATALOG_GENRES',
        args: ['playlist-1', stalkerCatalogGenreQuery],
        payload: { playlistId: 'playlist-1', query: stalkerCatalogGenreQuery },
    },
    {
        operation: 'DB_GET_STALKER_CATALOG_ITEM',
        args: ['playlist-1', 'vod', '42'],
        payload: { playlistId: 'playlist-1', type: 'vod', providerId: '42' },
    },
];
