/**
 * VOD multi-source IPC event handlers
 * Cross-playlist movie discovery plus the per-movie pinned source.
 */

import type {
    LiveChannelCopiesRequest,
    StreamPassportKey,
    StreamPassportUpdate,
    VodSourcePin,
} from '@iptvnator/shared/interfaces';
import type { FindTitleSourcesRequest } from '../../database/operations/title-sources.operations';
import {
    handleBridgeWorkerRequest,
    handleWorkerRequest,
} from './worker-events.utils';

handleBridgeWorkerRequest(
    'DB_FIND_TITLE_SOURCES',
    (request: FindTitleSourcesRequest) => ({ request })
);

handleBridgeWorkerRequest(
    'DB_FIND_LIVE_CHANNEL_COPIES',
    (request: LiveChannelCopiesRequest) => ({ request })
);

handleBridgeWorkerRequest(
    'DB_GET_STREAM_PASSPORTS',
    (keys: StreamPassportKey[]) => ({ keys })
);

handleBridgeWorkerRequest(
    'DB_SAVE_STREAM_PASSPORT',
    (update: StreamPassportUpdate) => ({ update })
);

handleBridgeWorkerRequest('DB_GET_VOD_SOURCE_PIN', (matchKeys: string[]) => ({
    matchKeys,
}));

handleBridgeWorkerRequest('DB_LIST_VOD_SOURCE_PINS', (playlistId: string) => ({
    playlistId,
}));

handleBridgeWorkerRequest(
    'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
    (playlistId: string) => ({ playlistId })
);

handleWorkerRequest(
    'DB_SET_VOD_SOURCE_PIN',
    (
        pin: VodSourcePin,
        retireKeys: string[] = [],
        aliasKeys: string[] = []
    ) => ({
        pin,
        retireKeys,
        aliasKeys,
    })
);

handleBridgeWorkerRequest('DB_CLEAR_VOD_SOURCE_PIN', (matchKeys: string[]) => ({
    matchKeys,
}));

handleBridgeWorkerRequest(
    'DB_REPLACE_VOD_SOURCE_PINS',
    (playlistId: string, pins: VodSourcePin[] = []) => ({ playlistId, pins })
);
