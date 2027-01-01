/**
 * Settings → Storage: delete a finished movie or episode download together
 * with its file. Removing a download elsewhere keeps the finished file; this
 * is the one path that deletes it, and only after the user confirmed.
 */

import { eq } from 'drizzle-orm';
import { lstat, unlink } from 'node:fs/promises';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { removeDownloadRequest } from './download-removal-requests';
import { hasRuntimeDownload, isDownloadCommitting } from './download-runtime';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Downloads');

type DeletionResult = { success: true } | { success: false; error: string };

/** Unlinks a regular file; a file that is already gone counts as deleted. */
async function unlinkRegularFile(filePath: string): Promise<string | null> {
    try {
        // lstat: a link planted at the path is never followed or removed.
        if (!(await lstat(filePath)).isFile()) {
            return 'Not a regular file';
        }
        await unlink(filePath);
        return null;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        return error instanceof Error ? error.message : String(error);
    }
}

export async function deleteDownloadWithFileRequest(
    downloadId: number
): Promise<DeletionResult> {
    const db = await getDatabase();
    const [row] = await db
        .select({
            filePath: schema.downloads.filePath,
            contentType: schema.downloads.contentType,
            status: schema.downloads.status,
        })
        .from(schema.downloads)
        .where(eq(schema.downloads.id, downloadId))
        .limit(1);
    if (!row) return { success: true };
    // Archives keep a journal of their own; only plain finished files here.
    if (
        row.status !== 'completed' ||
        (row.contentType !== 'vod' && row.contentType !== 'episode')
    ) {
        return { success: false, error: 'Only finished downloads' };
    }
    if (isDownloadCommitting(downloadId) || hasRuntimeDownload(downloadId)) {
        return { success: false, error: 'Download is busy' };
    }
    if (row.filePath) {
        const error = await unlinkRegularFile(row.filePath);
        if (error) {
            logger.error('Deleting the file failed:', error);
            return { success: false, error };
        }
    }
    const removed = await removeDownloadRequest(downloadId);
    return removed.success
        ? { success: true }
        : {
              success: false,
              error: ('error' in removed && removed.error) || 'Remove failed',
          };
}
