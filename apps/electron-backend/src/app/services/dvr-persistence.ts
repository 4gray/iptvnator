import type { DvrStartRecordingPayload } from '@iptvnator/shared/interfaces';
import { and, eq } from 'drizzle-orm';
import { stat } from 'node:fs/promises';
import { getDatabase } from '../database/connection';
import * as schema from '../database/schema';

const FINALIZE_STAT_TIMEOUT_MS = 3_000;

export async function statDvrFileBounded(
    filePath: string
): Promise<number | null> {
    if (!filePath) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), FINALIZE_STAT_TIMEOUT_MS);
    });
    const probe = stat(filePath).then(
        (s) => (s.isFile() ? s.size : null),
        () => null
    );
    try {
        return await Promise.race([probe, timeout]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

export async function insertManualDvrRow(params: {
    payload: DvrStartRecordingPayload;
    targetPath: string;
    channelName: string;
    persistedUrl: string | null;
    storedHeaders: string | null;
    sourceItemKey?: string;
}): Promise<number> {
    const db = await getDatabase();
    const meta = params.payload.metadata;
    const res = await db.insert(schema.recordings).values({
        ownerPid: process.pid,
        status: 'recording',
        recorderKind: 'dvr-manual',
        filePath: params.targetPath,
        channelName: params.channelName,
        channelLogoUrl: meta?.channelLogoUrl,
        playlistId: meta?.playlistId,
        playlistName: meta?.playlistName,
        sourceType: meta?.sourceType,
        epgChannelId: meta?.epgChannelId,
        programTitle: meta?.currentProgram?.title,
        programDescription: meta?.currentProgram?.description,
        programStart: meta?.currentProgram?.start,
        programStop: meta?.currentProgram?.stop,
        startedAt: new Date().toISOString(),
        streamUrl: params.persistedUrl,
        requestHeaders: params.storedHeaders,
        recordingDirectory: params.payload.directory?.trim() || null,
        sourceItemKey: params.sourceItemKey ?? null,
    });
    return Number(res.lastInsertRowid);
}

export async function updateDvrRowFilePath(
    rowId: number,
    targetPath: string
): Promise<void> {
    const db = await getDatabase();
    await db
        .update(schema.recordings)
        .set({
            filePath: targetPath,
            updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.recordings.id, rowId));
}

export async function finalizeDvrRecordingRow(params: {
    rowId: number;
    status: 'completed' | 'interrupted' | 'failed';
    fileSizeBytes: number | null;
    errorMessage?: string;
}): Promise<void> {
    const now = new Date().toISOString();
    const db = await getDatabase();
    await db
        .update(schema.recordings)
        .set({
            status: params.status,
            endedAt: now,
            fileSizeBytes: params.fileSizeBytes,
            ...(params.errorMessage
                ? { errorMessage: params.errorMessage }
                : {}),
            updatedAt: now,
        })
        .where(
            and(
                eq(schema.recordings.id, params.rowId),
                eq(schema.recordings.status, 'recording')
            )
        );
}
