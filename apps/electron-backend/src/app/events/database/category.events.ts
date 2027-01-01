import { createHash } from 'node:crypto';
import { readSourceServerConfig } from '../../services/source-server-config';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
/**
 * Category IPC event handlers
 * Operations for managing categories within playlists
 */

import {
    handleBridgeWorkerRequest,
    handleWorkerRequest,
} from './worker-events.utils';

handleBridgeWorkerRequest(
    'DB_HAS_CATEGORIES',
    (playlistId: string, type: 'live' | 'movies' | 'series') => ({
        playlistId,
        type,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_CATEGORIES',
    (
        playlistId: string,
        type: 'live' | 'movies' | 'series',
        categorySelection?: CategorySelectionSnapshot
    ) => ({
        playlistId,
        type,
        ...(categorySelection === undefined ? {} : { categorySelection }),
    })
);

handleWorkerRequest(
    'DB_SAVE_CATEGORIES',
    (
        playlistId: string,
        categories: Array<{
            category_name: string;
            category_id: string | number;
        }>,
        type: 'live' | 'movies' | 'series',
        hiddenCategoryXtreamIds?: number[],
        lockedCategoryXtreamIds?: number[],
        retainedCategoryIds?: [number, number][]
    ) => ({
        playlistId,
        categories,
        type,
        hiddenCategoryXtreamIds,
        lockedCategoryXtreamIds,
        ...(retainedCategoryIds && { retainedCategoryIds }),
    })
);

handleBridgeWorkerRequest(
    'DB_SET_CATEGORY_LOCKS',
    (
        playlistId: string,
        type: 'live' | 'movies' | 'series',
        lockedXtreamIds: number[]
    ) => ({
        playlistId,
        type,
        lockedXtreamIds: Array.isArray(lockedXtreamIds) ? lockedXtreamIds : [],
    })
);

handleWorkerRequest(
    'DB_UPDATE_CATEGORY_VISIBILITY',
    (categoryIds: number[], hidden: boolean, explicit?: boolean) => ({
        categoryIds,
        hidden,
        ...(explicit === undefined ? {} : { explicit }),
    })
);

handleBridgeWorkerRequest(
    'DB_GET_ALL_CATEGORIES',
    (playlistId: string, type: 'live' | 'movies' | 'series') => ({
        playlistId,
        type,
    })
);

function requireConnectedOwner(instanceId: string): void {
    const connection = readSourceServerConfig();
    if (
        !connection ||
        connection.instanceId !== instanceId ||
        process.env['IPTVNATOR_SOURCE_PROFILE'] !==
            createHash('sha256').update(instanceId).digest('hex')
    )
        throw new Error('No verified connected category import owner');
}

handleBridgeWorkerRequest(
    'DB_RECOVER_XTREAM_CATEGORY_IDS',
    (playlistId, categories, type, instanceId) => {
        requireConnectedOwner(instanceId);
        return { playlistId, categories, type };
    }
);

// The renderer can identify the connected owner but cannot supply a path.
handleBridgeWorkerRequest(
    'DB_READ_STANDALONE_CATEGORY_SELECTION',
    (playlistId, type, instanceId) => {
        requireConnectedOwner(instanceId);
        return { playlistId, type };
    }
);
