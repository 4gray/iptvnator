/**
 * Settings → Storage: how much disk space the app occupies and the two
 * clean-ups that have no other home (image cache, database compaction).
 */

import type {
    CompactDatabaseResult,
    DatabaseStorageUsage,
    ElectronBridgeErrorResult,
    StorageUsage,
} from '@iptvnator/shared/interfaces';
import { getIptvnatorDataRoot } from '@iptvnator/shared/database/path-utils';
import { ipcMain, session, shell } from 'electron';
import { statfs } from 'node:fs/promises';
import { getDatabase } from '../database/connection';
import { databaseWorkerClient } from '../services/database-worker-client';

async function freeDiskBytes(directory: string): Promise<number | null> {
    try {
        const stats = await statfs(directory);
        return Number(stats.bavail) * Number(stats.bsize);
    } catch {
        return null;
    }
}

async function imageCacheBytes(): Promise<number> {
    try {
        return await session.defaultSession.getCacheSize();
    } catch {
        return 0;
    }
}

ipcMain.handle('STORAGE_GET_USAGE', async (): Promise<StorageUsage> => {
    // The worker opens the file without migrating it: wait for the schema.
    await getDatabase();
    const dataDirectory = getIptvnatorDataRoot();
    const [database, cacheBytes, freeBytes] = await Promise.all([
        databaseWorkerClient.request<DatabaseStorageUsage>(
            'DB_GET_STORAGE_USAGE',
            {}
        ),
        imageCacheBytes(),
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
});

ipcMain.handle(
    'STORAGE_COMPACT_DATABASE',
    async (): Promise<CompactDatabaseResult> => {
        await getDatabase();
        return databaseWorkerClient.request<CompactDatabaseResult>(
            'DB_COMPACT_DATABASE',
            {}
        );
    }
);

ipcMain.handle(
    'STORAGE_CLEAR_IMAGE_CACHE',
    async (): Promise<ElectronBridgeErrorResult> => {
        try {
            await session.defaultSession.clearCache();
            return { success: true };
        } catch (error) {
            console.error('[Storage] Clearing the image cache failed:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }
);

ipcMain.handle(
    'STORAGE_REVEAL_DATA_DIRECTORY',
    async (): Promise<ElectronBridgeErrorResult> => {
        const error = await shell.openPath(getIptvnatorDataRoot());
        return error ? { success: false, error } : { success: true };
    }
);
