/**
 * Settings → Storage: how much disk space the app occupies and the two
 * clean-ups that have no other home (browser cache, database compaction).
 */

import type {
    CompactDatabaseResult,
    DatabaseStorageUsage,
    ElectronBridgeErrorResult,
    StorageUsage,
} from '@iptvnator/shared/interfaces';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import { ipcMain, shell } from 'electron';
import { statfs } from 'node:fs/promises';
import { getDatabase } from '../database/connection';
import { databaseWorkerClient } from '../services/database-worker-client';
import { browserCacheBytes, clearBrowserCache } from './storage-browser-cache';
import { createLogger } from '@iptvnator/shared/logging';
import { handleBridgeInvoke } from './bridge-invoke-handler';

const logger = createLogger('Storage');

async function freeDiskBytes(directory: string): Promise<number | null> {
    try {
        const stats = await statfs(directory);
        return Number(stats.bavail) * Number(stats.bsize);
    } catch {
        return null;
    }
}

handleBridgeInvoke(
    ipcMain,
    'storageGetUsage',
    async (): Promise<StorageUsage> => {
        // The worker opens the file without migrating it: wait for the schema.
        await getDatabase();
        const dataDirectory = getIptvnatorDataRoot();
        const [database, cacheBytes, freeBytes] = await Promise.all([
            databaseWorkerClient.request<DatabaseStorageUsage>(
                'DB_GET_STORAGE_USAGE',
                {}
            ),
            browserCacheBytes(),
            freeDiskBytes(dataDirectory),
        ]);

        return {
            measuredAt: Date.now(),
            databaseBytes: database.fileBytes,
            dataDirectory,
            freeDiskBytes: freeBytes,
            parts: [
                ...database.parts,
                {
                    kind: 'image-cache',
                    bytes: cacheBytes,
                    estimated: false,
                    items: [],
                },
            ],
        };
    }
);

handleBridgeInvoke(
    ipcMain,
    'storageCompactDatabase',
    async (): Promise<CompactDatabaseResult> => {
        await getDatabase();
        return databaseWorkerClient.request<CompactDatabaseResult>(
            'DB_COMPACT_DATABASE',
            {}
        );
    }
);

handleBridgeInvoke(
    ipcMain,
    'storageClearImageCache',
    async (): Promise<ElectronBridgeErrorResult> => {
        try {
            await clearBrowserCache();
            return { success: true };
        } catch (error) {
            logger.error('Clearing the browser cache failed:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'storageRevealDataDirectory',
    async (): Promise<ElectronBridgeErrorResult> => {
        const error = await shell.openPath(getIptvnatorDataRoot());
        return error ? { success: false, error } : { success: true };
    }
);
