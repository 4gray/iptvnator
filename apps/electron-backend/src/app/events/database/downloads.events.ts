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
                console.warn(
                    '[Downloads] Ignoring invalid folder authorization:',
                    error
                );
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
        console.error('Error verifying managed download path:', error);
        return false;
    }
}

ipcMain.handle(
    'DOWNLOADS_START',
    async (_event, data: StartDownloadRequest) => {
        try {
            return await startDownloadRequest(
                data,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error enqueuing download:', error);
            throw error;
        }
    }
);

ipcMain.handle('DOWNLOADS_CANCEL', async (_event, downloadId: number) => {
    try {
        console.log('[Downloads] Cancel download:', downloadId);
        return (await cancelDownload(downloadId))
            ? { success: true }
            : { error: 'Download not found in queue', success: false };
    } catch (error) {
        console.error('[Downloads] Error canceling download:', error);
        throw error;
    }
});

ipcMain.handle('DOWNLOADS_PAUSE', async (_event, downloadId: number) => {
    try {
        console.log('[Downloads] Pause download:', downloadId);
        return (await pauseDownload(downloadId))
            ? { success: true }
            : { error: 'Download not found in queue', success: false };
    } catch (error) {
        console.error('[Downloads] Error pausing download:', error);
        throw error;
    }
});

ipcMain.handle(
    'DOWNLOADS_RESUME',
    async (_event, downloadId: number, downloadFolder: string) => {
        try {
            return await resumeDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error resuming download:', error);
            throw error;
        }
    }
);

ipcMain.handle(
    'DOWNLOADS_RETRY',
    async (_event, downloadId: number, downloadFolder: string) => {
        try {
            return await retryDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error retrying download:', error);
            throw error;
        }
    }
);

ipcMain.handle(
    'DOWNLOADS_REDOWNLOAD_MISSING',
    async (_event, downloadId: number) => {
        const result = await redownloadMissingRequest(downloadId);
        if (result.recovered) {
            broadcastDownloadUpdate();
        }
        return result;
    }
);

ipcMain.handle('DOWNLOADS_REMOVE', async (_event, downloadId: number) => {
    const result = await removeDownloadRequest(downloadId);
    if (result.success) scheduleDownloadArtworkReconcile();
    return result;
});

ipcMain.handle(
    'DOWNLOADS_DELETE_WITH_FILE',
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

ipcMain.handle('DOWNLOADS_GET_LIST', async (_event, playlistId?: string) => {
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
        console.error('[Downloads] Error getting download list:', error);
        throw error;
    }
});

ipcMain.handle('DOWNLOADS_GET', async (_event, downloadId: number) => {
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
        console.error('[Downloads] Error getting download:', error);
        throw error;
    }
});

ipcMain.handle(
    'DOWNLOADS_UPDATE_METADATA',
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

ipcMain.handle('DOWNLOADS_GET_DEFAULT_FOLDER', async () => {
    return downloadDirectoryAuthorizer.getPreferredDirectory();
});

ipcMain.handle('DOWNLOADS_SELECT_FOLDER', async () => {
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

ipcMain.handle('DOWNLOADS_REVEAL_FILE', async (_event, filePath: string) => {
    if (
        !(await isManagedDownloadFile(filePath)) ||
        (await isDownloadFileMissing(filePath))
    ) {
        return { error: 'File not found', success: false };
    }
    shell.showItemInFolder(filePath);
    return { success: true };
});

ipcMain.handle('DOWNLOADS_PLAY_FILE', async (_event, filePath: string) => {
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
});

ipcMain.handle(
    'DOWNLOADS_CLEAR_COMPLETED',
    async (_event, playlistId?: string) => {
        try {
            return await clearCompletedDownloadsRequest(playlistId);
        } finally {
            scheduleDownloadArtworkReconcile();
        }
    }
);

export { resetStaleDownloads, scheduleDownloadArtworkReconcile, setMainWindow };
