import { ipcMain } from 'electron';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import { epgSearchWorkerClient } from '../../services/database-worker-client';
import { handleBridgeInvoke } from '../bridge-invoke-handler';

handleBridgeInvoke(
    ipcMain,
    'searchEpgPrograms',
    async (_event, searchTerm: string, limit = 50) => {
        const term = searchTerm.trim();
        if (!term) return [];

        // Use the migrated connection's file even if disconnect has already
        // cleared the profile selector for the next launch.
        const { $client } = await getDatabase();
        return epgSearchWorkerClient.request<ElectronBridgeEpgSearchProgram[]>(
            'DB_SEARCH_EPG_PROGRAMS',
            { term, limit },
            { epgDatabasePath: $client.name }
        );
    }
);
