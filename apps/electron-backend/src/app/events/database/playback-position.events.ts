/**
 * Playback Position IPC event handlers
 * Operations for managing video playback progress
 */

import { handleBridgeWorkerRequest } from './worker-events.utils';
import { readSourceServerConfig } from '../../services/source-server-config';
import type { ActivityLocalRequest } from '@iptvnator/shared/interfaces/activity-sync';

handleBridgeWorkerRequest(
    'DB_ACTIVITY_LOCAL',
    (request: ActivityLocalRequest) => {
        const selected = readSourceServerConfig();
        if (!selected || request?.instanceId !== selected.instanceId)
            throw new Error('Activity profile mismatch');
        return request;
    }
);

handleBridgeWorkerRequest(
    'DB_SAVE_PLAYBACK_POSITION',
    (playlistId: string, data: unknown) => ({
        playlistId,
        data,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_PLAYBACK_POSITION',
    (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) => ({
        playlistId,
        contentXtreamId,
        contentType,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_SERIES_PLAYBACK_POSITIONS',
    (playlistId: string, seriesXtreamId: number) => ({
        playlistId,
        seriesXtreamId,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_RECENT_PLAYBACK_POSITIONS',
    (playlistId: string, limit?: number) => ({
        playlistId,
        limit,
    })
);

handleBridgeWorkerRequest(
    'DB_GET_ALL_PLAYBACK_POSITIONS',
    (playlistId: string) => ({
        playlistId,
    })
);

handleBridgeWorkerRequest(
    'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
    (playlistId: string) => ({
        playlistId,
    })
);

handleBridgeWorkerRequest(
    'DB_CLEAR_PLAYBACK_POSITION',
    (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) => ({
        playlistId,
        contentXtreamId,
        contentType,
    })
);

handleBridgeWorkerRequest(
    'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    (playlistId: string, items: unknown[]) => ({
        playlistId,
        items,
    })
);

handleBridgeWorkerRequest(
    'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    (
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ) => ({
        playlistId,
        items,
    })
);

handleBridgeWorkerRequest(
    'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
    (playlistId: string, items: unknown[]) => ({ playlistId, items })
);
