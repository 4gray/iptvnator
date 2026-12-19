import {
    clearCompletedDownloadsRequest,
    removeDownloadRequest,
} from './download-removal-requests';
import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import { eq } from 'drizzle-orm';
import { app, dialog, ipcMain, shell } from 'electron';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { DownloadDirectoryAuthorizer } from './download-directory-authorization';
import {
    decorateDownloadItemAsync,
    getDownloadFileAvailabilityWithTimeoutAsync,
} from './download-file-availability';
import { updateDownloadMetadataRequest } from './download-metadata-update';
import {
    getDownloadArtworkCache,
    scheduleDownloadArtworkReconcile,
} from './download-artwork-runtime';
import type { DownloadArtworkRow } from './download-artwork-references';
import { isDownloadMediaFile } from './download-media-file';
import {
    resumeDownloadRequest,
    retryDownloadRequest,
    startDownloadRequest,
    type StartDownloadRequest,
} from './download-requests';
import { redownloadMissingRequest } from './download-redownload';
import { deleteDownloadWithFileRequest } from './download-file-deletion';
import { resetStaleDownloads } from './download-recovery';
import {
    broadcastDownloadUpdate,
    cancelDownload,
    pauseDownload,
    setMainWindow,
} from './download-runtime';
import { createLogger } from '@iptvnator/shared/logging';
import { handleBridgeInvoke } from '../bridge-invoke-handler';

const logger = createLogger('Downloads');

function getDownloadAuthorizationPath(): string {
    return join(
        app.getPath('userData'),
        'download-directory-authorization.json'
    );
}

const downloadDirectoryAuthorizer = new DownloadDirectoryAuthorizer({
    getDefaultDirectory: () => app.getPath('downloads'),
    loadSelectedDirectory: async () => {
        try {
            const stored = JSON.parse(
                await readFile(getDownloadAuthorizationPath(), 'utf-8')
            ) as { directory?: unknown };
            return typeof stored.directory === 'string'
                ? stored.directory
                : null;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                logger.warn('Ignoring invalid folder authorization:', error);
            }
            return null;
        }
    },
    saveSelectedDirectory: async (directory) => {
        const authorizationPath = getDownloadAuthorizationPath();
        const temporaryPath = `${authorizationPath}.${process.pid}.tmp`;
        await mkdir(app.getPath('userData'), { recursive: true });
        await writeFile(
            temporaryPath,
            JSON.stringify({ directory, version: 1 }),
            'utf-8'
        );
        await rename(temporaryPath, authorizationPath);
    },
});

async function isManagedDownloadFile(filePath: string): Promise<boolean> {
    if (!filePath) {
        return false;
    }
    try {
        const db = await getDatabase();
        const rows = await db
            .select({ id: schema.downloads.id })
            .from(schema.downloads)
            .where(eq(schema.downloads.filePath, filePath))
            .limit(1);
        return rows.length > 0;
    } catch (error) {
        logger.error('Error verifying managed download path:', error);
        return false;
    }
}

handleBridgeInvoke(
    ipcMain,
    'downloadsStart',
    async (_event, data: StartDownloadRequest) => {
        try {
            return await startDownloadRequest(
                data,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            logger.error('Error enqueuing download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsCancel',
    async (_event, downloadId: number) => {
        try {
            logger.info('Cancel download:', downloadId);
            return (await cancelDownload(downloadId))
                ? { success: true }
                : { error: 'Download not found in queue', success: false };
        } catch (error) {
            logger.error('Error canceling download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsPause',
    async (_event, downloadId: number) => {
        try {
            logger.info('Pause download:', downloadId);
            return (await pauseDownload(downloadId))
                ? { success: true }
                : { error: 'Download not found in queue', success: false };
        } catch (error) {
            logger.error('Error pausing download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsResume',
    async (_event, downloadId: number, downloadFolder: string) => {
        try {
            return await resumeDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            logger.error('Error resuming download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsRetry',
    async (_event, downloadId: number, downloadFolder: string) => {
        try {
            return await retryDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            logger.error('Error retrying download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsRedownloadMissing',
    async (_event, downloadId: number) => {
        const result = await redownloadMissingRequest(downloadId);
        if (result.recovered) {
            broadcastDownloadUpdate();
        }
        return result;
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsRemove',
    async (_event, downloadId: number) => {
        const result = await removeDownloadRequest(downloadId);
        if (result.success) scheduleDownloadArtworkReconcile();
        return result;
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsDeleteWithFile',
    async (_event, downloadId: number) => {
        const result = await deleteDownloadWithFileRequest(downloadId);
        if (result.success) scheduleDownloadArtworkReconcile();
        return result;
    }
);

/** Adds `offlineArtwork` (remote URL → cached local URL) to a list item. */
async function withOfflineArtwork<T extends DownloadArtworkRow>(
    item: T
): Promise<T & { offlineArtwork?: Record<string, string> }> {
    const offlineArtwork =
        await getDownloadArtworkCache().localArtworkFor(item);
    return offlineArtwork ? { ...item, offlineArtwork } : item;
}

handleBridgeInvoke(
    ipcMain,
    'downloadsGetList',
    async (_event, playlistId?: string) => {
        try {
            const db = await getDatabase();
            const query = db.select().from(schema.downloads);
            const rows = await (playlistId
                ? query
                      .where(eq(schema.downloads.playlistId, playlistId))
                      .orderBy(schema.downloads.createdAt)
                : query.orderBy(schema.downloads.createdAt));
            getDownloadArtworkCache().scheduleIfStale();
            return Promise.all(
                rows.map(async (row) =>
                    withOfflineArtwork(await decorateDownloadItemAsync(row))
                )
            );
        } catch (error) {
            logger.error('Error getting download list:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsGet',
    async (_event, downloadId: number) => {
        try {
            const db = await getDatabase();
            const result = await db
                .select()
                .from(schema.downloads)
                .where(eq(schema.downloads.id, downloadId))
                .limit(1);
            return result[0]
                ? await withOfflineArtwork(
                      await decorateDownloadItemAsync(result[0])
                  )
                : null;
        } catch (error) {
            logger.error('Error getting download:', error);
            throw error;
        }
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsUpdateMetadata',
    async (
        _event,
        downloadId: number,
        metadataSnapshot: DownloadMetadataSnapshot
    ) => {
        const result = await updateDownloadMetadataRequest(
            downloadId,
            metadataSnapshot
        );
        if (result.success) scheduleDownloadArtworkReconcile();
        return result;
    }
);

handleBridgeInvoke(ipcMain, 'downloadsGetDefaultFolder', async () => {
    return downloadDirectoryAuthorizer.getPreferredDirectory();
});

handleBridgeInvoke(ipcMain, 'downloadsSelectFolder', async () => {
    const result = await dialog.showOpenDialog({
        defaultPath: app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select Download Folder',
    });
    if (result.canceled || result.filePaths.length === 0) {
        return null;
    }
    return downloadDirectoryAuthorizer.authorizeSelectedDirectory(
        result.filePaths[0]
    );
});

async function isDownloadFileMissing(filePath: string): Promise<boolean> {
    const availability = await getDownloadFileAvailabilityWithTimeoutAsync({
        filePath,
        status: 'completed',
    });
    return availability === 'missing';
}

handleBridgeInvoke(
    ipcMain,
    'downloadsRevealFile',
    async (_event, filePath: string) => {
        if (
            !(await isManagedDownloadFile(filePath)) ||
            (await isDownloadFileMissing(filePath))
        ) {
            return { error: 'File not found', success: false };
        }
        shell.showItemInFolder(filePath);
        return { success: true };
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsPlayFile',
    async (_event, filePath: string) => {
        if (!isDownloadMediaFile(filePath)) {
            return { error: 'Unsupported download media type', success: false };
        }
        if (
            !(await isManagedDownloadFile(filePath)) ||
            (await isDownloadFileMissing(filePath))
        ) {
            return { error: 'File not found', success: false };
        }
        const error = await shell.openPath(filePath);
        if (!error) {
            return { success: true };
        }
        return (await isDownloadFileMissing(filePath))
            ? { error: 'File not found', success: false }
            : { error, success: false };
    }
);

handleBridgeInvoke(
    ipcMain,
    'downloadsClearCompleted',
    async (_event, playlistId?: string) => {
        try {
            return await clearCompletedDownloadsRequest(playlistId);
        } finally {
            scheduleDownloadArtworkReconcile();
        }
    }
);

export { resetStaleDownloads, scheduleDownloadArtworkReconcile, setMainWindow };
