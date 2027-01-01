/**
 * Sports (Settings → Labs → Sports): the scan and matching run in the
 * read-only EPG worker (`sports-guide.operations`), off the main thread.
 */
import { ipcMain } from 'electron';
import type { SportsGuideResponse } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';
import { getDatabase } from '../../database/connection';
import { normalizeSportsGuideRequest } from '../../database/operations/sports/guide-request';
import { epgSearchWorkerClient } from '../../services/database-worker-client';
import { getParentalLockActive } from '../../services/parental-lock-state';

const logger = createLogger('EPG DB');

ipcMain.handle('EPG_DB_FIND_SPORTS_GUIDE', async (_event, request: unknown) => {
    const normalized = normalizeSportsGuideRequest(request);
    if (!normalized) return null;
    try {
        // The migrated connection's file, as the programme search uses.
        const { $client } = await getDatabase();
        return await epgSearchWorkerClient.request<SportsGuideResponse>(
            'DB_FIND_SPORTS_GUIDE',
            // The EPG worker gets no lock updates: send the current state.
            { ...normalized, parentalLockActive: getParentalLockActive() },
            { epgDatabasePath: $client.name }
        );
    } catch (error) {
        // The error object only: a request can name locked group titles.
        logger.error('Error building the sports guide:', error);
        throw error;
    }
});
