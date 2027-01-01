/**
 * Explore "On air" (Settings → Labs → Explore): the scan and matching run in
 * the read-only EPG worker (`epg-airings.operations`), off the main thread.
 */
import { ipcMain } from 'electron';
import type { ElectronBridgeEpgAiring } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';
import { getDatabase } from '../../database/connection';
import { normalizeAiringsRequest } from '../../database/operations/epg-airings';
import { epgSearchWorkerClient } from '../../services/database-worker-client';
import { getParentalLockActive } from '../../services/parental-lock-state';

const logger = createLogger('EPG DB');

ipcMain.handle('EPG_DB_FIND_AIRINGS', async (_event, request: unknown) => {
    const normalized = normalizeAiringsRequest(request);
    if (!normalized) return {};
    try {
        // The migrated connection's file, as the programme search uses.
        const { $client } = await getDatabase();
        return await epgSearchWorkerClient.request<
            Record<string, ElectronBridgeEpgAiring[]>
        >(
            'DB_FIND_EPG_AIRINGS',
            // The EPG worker gets no lock updates: send the current state.
            { ...normalized, parentalLockActive: getParentalLockActive() },
            {
                epgDatabasePath: $client.name,
            }
        );
    } catch (error) {
        logger.error('Error finding airings:', error);
        throw error;
    }
});
