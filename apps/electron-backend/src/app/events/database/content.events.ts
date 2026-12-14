/**
 * Content IPC event handlers
 * Operations for managing and searching content (streams, movies, series)
 */

import { ipcMain } from 'electron';
import {
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';
import type {
    ContentMetadataPatch,
    GlobalSearchPaginationOptions,
    GlobalSearchResultSource,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Database');

handleWorkerRequest(
    'DB_HAS_CONTENT',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_GET_CONTENT',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_GET_GLOBAL_RECENTLY_ADDED',
    (
        kind: 'all' | 'vod' | 'series' = 'all',
        limit = 200,
        playlistType?:
            'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url'
    ) => ({
        kind,
        limit,
        playlistType,
    })
);

ipcMain.handle(
    'DB_SAVE_CONTENT',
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

handleWorkerRequest(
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

handleWorkerRequest(
    'DB_SET_CONTENT_METADATA_IF_MISSING',
    (contentId: number, patch?: ContentMetadataPatch) => ({
        contentId,
        patch,
    })
);

handleWorkerRequest(
    'DB_SEARCH_CONTENT',
    (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden = false
    ) => ({
        playlistId,
        searchTerm,
        types,
        excludeHidden,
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
