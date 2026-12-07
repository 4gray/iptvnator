import { ipcMain } from 'electron';
import type { ElectronBridgeEpgSearchProgram } from '@iptvnator/shared/interfaces';
import { getDatabase } from '../../database/connection';
import { epgSearchWorkerClient } from '../../services/database-worker-client';

ipcMain.handle(
    'DB_SEARCH_EPG_PROGRAMS',
    async (_event, searchTerm: string, limit = 50) => {
        const term = searchTerm.trim();
        if (!term) return [];

        // The worker opens SQLite directly and needs the migrated schema.
        await getDatabase();
        return epgSearchWorkerClient.request<ElectronBridgeEpgSearchProgram[]>(
            'DB_SEARCH_EPG_PROGRAMS',
            { term, limit }
        );
    }
);
