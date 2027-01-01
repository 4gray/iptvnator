import {
    readArchiveFinalizations,
    recordArchiveCleanupPath,
} from './download-catchup-journal';
import { removeJournaledCatchupPartial } from './download-catchup-removal';
import { catchupForDownload } from './download-catchup';
import { and, eq, sql } from 'drizzle-orm';
import { accessSync, constants } from 'node:fs';
import { basename, dirname } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { assertRemoteUrlAllowed } from '../url-safety';
import { isAvailableDownloadFile } from './download-file-availability';
import { removePartialDownloadFile } from './download-file-path';
import { resolveStoredDownloadHeaders } from './download-request-headers';
import { assertDownloadMediaFile } from './download-media-file';
import { enqueueDownload } from './download-runtime';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Downloads');

export interface RedownloadMissingResult {
    error?: string;
    recovered?: boolean;
    success: boolean;
}

function isWritableDirectory(directory: string): boolean {
    try {
        accessSync(directory, constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

function hasNoChanges(result: unknown): boolean {
    return (
        typeof result === 'object' &&
        result !== null &&
        'changes' in result &&
        (result as { changes: number }).changes === 0
    );
}

export async function redownloadMissingRequest(
    downloadId: number
): Promise<RedownloadMissingResult> {
    const db = await getDatabase();
    const rows = await db
        .select()
        .from(schema.downloads)
        .where(eq(schema.downloads.id, downloadId))
        .limit(1);
    const item = rows[0];

    if (!item) {
        return { error: 'Download not found', success: false };
    }
    if (item.status !== 'completed') {
        return {
            error: 'Can only re-download missing completed files',
            success: false,
        };
    }
    if (item.filePath) assertDownloadMediaFile(item.filePath);
    if (isAvailableDownloadFile(item.filePath)) {
        return { recovered: true, success: true };
    }
    if (!item.filePath || !isWritableDirectory(dirname(item.filePath))) {
        return { error: 'Download folder is unavailable', success: false };
    }

    const catchup = catchupForDownload(item);
    await assertRemoteUrlAllowed(item.url, { allowPrivateNetworks: true });
    const headers = await resolveStoredDownloadHeaders(db, item);

    try {
        if (catchup) {
            const proof = (await readArchiveFinalizations(db, [item.id])).get(
                item.id
            );
            removeJournaledCatchupPartial(item.filePath, proof, (path) => {
                if (proof) recordArchiveCleanupPath(db, item.id, proof, path);
            });
        } else removePartialDownloadFile(item.filePath);
    } catch (error) {
        logger.error(
            'Failed to delete partial before missing-file recovery:',
            error
        );
        return {
            error: 'Could not delete the previous partial file',
            success: false,
        };
    }

    const claim = await db
        .update(schema.downloads)
        .set({
            bytesDownloaded: 0,
            ...(catchup ? { filePath: null } : {}),
            errorMessage: null,
            resumeValidator: null,
            status: 'queued',
            totalBytes: null,
            updatedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(
            and(
                eq(schema.downloads.id, item.id),
                eq(schema.downloads.status, 'completed')
            )
        );
    if (hasNoChanges(claim)) {
        return {
            error: 'Download is no longer recoverable',
            success: false,
        };
    }

    enqueueDownload({
        catchup,
        directory: dirname(item.filePath),
        fileName: basename(item.filePath),
        filePath: catchup ? null : item.filePath,
        headers,
        id: item.id,
        resumeValidator: null,
        totalBytes: null,
        url: item.url,
    });
    return { success: true };
}
