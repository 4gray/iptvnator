import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
/**
 * Content IPC event handlers
 * Operations for managing and searching content (streams, movies, series)
 */

import { ipcMain } from 'electron';
import {
    handleBridgeWorkerRequest,
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';
import type {
    CategorySearchPolicy,
    ContentMetadataPatch,
    GlobalSearchPaginationOptions,
    GlobalSearchResultSource,
    XtreamContentTextReadOptions,
} from '@iptvnator/shared/interfaces';
import type { LibraryRequest } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';
import { handleBridgeInvoke } from '../bridge-invoke-handler';

const logger = createLogger('Database');

handleBridgeWorkerRequest(
    'DB_HAS_CONTENT',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_CONTENT',
    (
        playlistId: string,
        type: 'live' | 'movie' | 'series',
        options?:
            Partial<XtreamContentTextReadOptions> | CategorySelectionSnapshot
    ) =>
        options &&
        typeof options === 'object' &&
        'text' in options &&
        Object.keys(options).every((key) => key === 'text')
            ? {
                  playlistId,
                  type,
                  ...(options.text === true ? { text: true } : {}),
              }
            : {
                  playlistId,
                  type,
                  ...(options === undefined
                      ? {}
                      : { categorySelection: options }),
              }
);

handleBridgeWorkerRequest(
    'DB_GET_CONTENT_HEAD',
    (
        playlistId: string,
        type: 'movie' | 'series',
        limit: number,
        categorySelection?: CategorySelectionSnapshot
    ) => ({
        playlistId,
        type,
        limit,
        ...(categorySelection === undefined ? {} : { categorySelection }),
    })
);

handleBridgeWorkerRequest('DB_LIBRARY', (request: LibraryRequest) => request);

handleBridgeWorkerRequest(
    'DB_GET_GLOBAL_RECENTLY_ADDED',
    (
        kind: 'all' | 'vod' | 'series' = 'all',
        limit = 200,
        playlistType?:
            'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url',
        categoryPolicy?: CategorySearchPolicy
    ) => ({
        kind,
        limit,
        playlistType,
        ...(categoryPolicy === undefined ? {} : { categoryPolicy }),
    })
);

handleBridgeInvoke(
    ipcMain,
    'dbSaveContent',
    async (
        event,
        playlistId: string,
        streams: Array<Record<string, unknown>>,
        type: 'live' | 'movie' | 'series',
        operationId?: string
    ) => {
        try {
            return await requestWorkerWithEvents(event, 'DB_SAVE_CONTENT', {
                playlistId,
                streams,
                type,
                operationId,
            });
        } catch (error) {
            logger.error('Error handling DB_SAVE_CONTENT:', error);
            throw error;
        }
    }
);

handleBridgeWorkerRequest(
    'DB_CLEAR_XTREAM_IMPORT_CACHE',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_GET_CONTENT_BY_XTREAM_ID',
    (
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number,
        excludeLocked?: boolean,
        fallbackToUniqueCategory?: boolean
    ) => ({
        xtreamId,
        playlistId,
        contentType,
        ...(identity ? { identity } : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
        ...(excludeLocked === true ? { excludeLocked: true } : {}),
        ...(fallbackToUniqueCategory === true
            ? { fallbackToUniqueCategory: true }
            : {}),
    })
);

handleBridgeWorkerRequest(
    'DB_SET_CONTENT_METADATA_IF_MISSING',
    (contentId: number, patch?: ContentMetadataPatch) => ({
        contentId,
        patch,
    })
);

handleBridgeWorkerRequest(
    'DB_SEARCH_CONTENT',
    (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden = false,
        categoryPolicy?: CategorySearchPolicy
    ) => ({
        playlistId,
        searchTerm,
        types,
        excludeHidden,
        ...(categoryPolicy === undefined ? {} : { categoryPolicy }),
    })
);

handleWorkerRequest<
    [
        string,
        string[],
        boolean | undefined,
        GlobalSearchResultSource[]?,
        GlobalSearchPaginationOptions?,
    ]
>(
    'DB_GLOBAL_SEARCH',
    (
        searchTerm: string,
        types: string[],
        excludeHidden = false,
        sources?: GlobalSearchResultSource[],
        options?: GlobalSearchPaginationOptions
    ) => {
        const payload: {
            searchTerm: string;
            types: string[];
            excludeHidden: boolean;
            sources?: GlobalSearchResultSource[];
            options?: GlobalSearchPaginationOptions;
        } = {
            searchTerm,
            types,
            excludeHidden,
        };

        if (sources?.length) {
            payload.sources = sources;
        }

        if (options) {
            payload.options = options;
        }

        return payload;
    }
);
