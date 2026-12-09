import type { RecordingProgramSnapshot } from '@iptvnator/shared/interfaces';
import { desc, eq } from 'drizzle-orm';
import { ipcMain, shell } from 'electron';
import { unlink } from 'node:fs/promises';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { dvrSchedulerService } from '../../services/dvr-scheduler.service';
import { dvrService } from '../../services/dvr.service';
import { embeddedMpvNativeService } from '../../services/embedded-mpv-native.service';
import { embeddedMpvRecordingTracker } from '../../services/embedded-mpv-recording-tracker';
import { getDownloadFileAvailabilityWithTimeoutAsync } from './download-file-availability';
import { broadcastRecordingsUpdate } from './recording-broadcast';
import { decorateRecordingItem } from './recording-dvr-events';
import { sanitizeRecordingPrograms } from './recording-programs';

const UNLINK_TIMEOUT_MS = 1_000;

async function isManagedRecordingFile(filePath: string): Promise<boolean> {
    if (!filePath) {
        return false;
    }
    try {
        const db = await getDatabase();
        const rows = await db
            .select({ id: schema.recordings.id })
            .from(schema.recordings)
            .where(eq(schema.recordings.filePath, filePath))
            .limit(1);
        return rows.length > 0;
    } catch (error) {
        console.error('Error verifying managed recording path:', error);
        return false;
    }
}

ipcMain.handle('RECORDINGS_GET_LIST', async (_event, playlistId?: string) => {
    try {
        const db = await getDatabase();
        const query = db.select().from(schema.recordings);
        const rows = await (playlistId
            ? query
                  .where(eq(schema.recordings.playlistId, playlistId))
                  .orderBy(desc(schema.recordings.startedAt))
            : query.orderBy(desc(schema.recordings.startedAt)));
        return Promise.all(rows.map((row) => decorateRecordingItem(row)));
    } catch (error) {
        console.error('[Recordings] Error getting recording list:', error);
        throw error;
    }
});

ipcMain.handle('RECORDINGS_GET', async (_event, recordingId: number) => {
    try {
        const db = await getDatabase();
        const result = await db
            .select()
            .from(schema.recordings)
            .where(eq(schema.recordings.id, recordingId))
            .limit(1);
        return result[0] ? await decorateRecordingItem(result[0]) : null;
    } catch (error) {
        console.error('[Recordings] Error getting recording:', error);
        throw error;
    }
});

ipcMain.handle('RECORDINGS_STOP', async (_event, recordingId: number) => {
    try {
        const db = await getDatabase();
        const result = await db
            .select()
            .from(schema.recordings)
            .where(eq(schema.recordings.id, recordingId))
            .limit(1);
        const row = result[0];
        if (!row) {
            return { error: 'Recording is not active', success: false };
        }
        if (row.status === 'scheduled') {
            await dvrSchedulerService.cancelScheduled(recordingId);
            return { success: true };
        }
        if (row.status !== 'recording') {
            return { error: 'Recording is not active', success: false };
        }
        if (
            row.ownerPid !== null &&
            row.ownerPid !== undefined &&
            row.ownerPid !== process.pid
        ) {
            return {
                error: 'Recording belongs to another IPTVnator instance',
                success: false,
            };
        }
        if (
            row.recorderKind === 'dvr-manual' ||
            row.recorderKind === 'dvr-scheduled'
        ) {
            await dvrService.stopRecording(recordingId);
            return { success: true };
        }
        if (!row.sessionId) {
            return { error: 'Recording is not active', success: false };
        }
        embeddedMpvNativeService.stopRecording(row.sessionId);
        return { success: true };
    } catch (error) {
        console.error('[Recordings] Error stopping recording:', error);
        return {
            error: error instanceof Error ? error.message : 'Stop failed',
            success: false,
        };
    }
});

ipcMain.handle('RECORDINGS_REMOVE', async (_event, recordingId: number) => {
    try {
        const db = await getDatabase();
        const result = await db
            .select()
            .from(schema.recordings)
            .where(eq(schema.recordings.id, recordingId))
            .limit(1);
        const row = result[0];
        if (!row) {
            return { error: 'Recording not found', success: false };
        }
        if (row.status === 'recording') {
            return {
                error: 'Stop the recording before removing it',
                success: false,
            };
        }
        if (row.status === 'scheduled') {
            dvrSchedulerService.cancelTimerOnly(recordingId);
        }
        if (row.status === 'failed' && row.filePath) {
            const otherOwners = await db
                .select({ id: schema.recordings.id })
                .from(schema.recordings)
                .where(eq(schema.recordings.filePath, row.filePath))
                .limit(2);
            const pathIsExclusive = otherOwners.every(
                (candidate) => candidate.id === row.id
            );
            if (pathIsExclusive) {
                let unlinkDeadline: ReturnType<typeof setTimeout> | undefined;
                await Promise.race([
                    unlink(row.filePath).catch(() => undefined),
                    new Promise<void>((resolve) => {
                        unlinkDeadline = setTimeout(resolve, UNLINK_TIMEOUT_MS);
                    }),
                ]);
                if (unlinkDeadline !== undefined) {
                    clearTimeout(unlinkDeadline);
                }
            }
        }
        await db
            .delete(schema.recordings)
            .where(eq(schema.recordings.id, recordingId));
        broadcastRecordingsUpdate();
        return { success: true };
    } catch (error) {
        console.error('[Recordings] Error removing recording:', error);
        return {
            error: error instanceof Error ? error.message : 'Remove failed',
            success: false,
        };
    }
});

ipcMain.handle(
    'RECORDINGS_UPDATE_PROGRAMS',
    async (
        _event,
        targetPath: string,
        programs: RecordingProgramSnapshot[]
    ) => {
        try {
            const sanitized = sanitizeRecordingPrograms(programs);
            if (!targetPath || sanitized === null) {
                return { error: 'Invalid programs payload', success: false };
            }
            await Promise.all([
                embeddedMpvRecordingTracker.whenSettled(),
                dvrService.whenSettled(),
            ]);
            const db = await getDatabase();
            const rows = await db
                .select()
                .from(schema.recordings)
                .where(eq(schema.recordings.filePath, targetPath))
                .orderBy(desc(schema.recordings.id))
                .limit(1);
            const row = rows[0];
            if (!row) {
                return { error: 'Recording not found', success: false };
            }
            const first = sanitized[0];
            await db
                .update(schema.recordings)
                .set({
                    programsJson: JSON.stringify(sanitized),
                    ...(row.programTitle || !first
                        ? {}
                        : {
                              programTitle: first.title,
                              programDescription: first.description,
                              programStart: first.start,
                              programStop: first.stop,
                          }),
                    updatedAt: new Date().toISOString(),
                })
                .where(eq(schema.recordings.id, row.id));
            broadcastRecordingsUpdate();
            return { success: true };
        } catch (error) {
            console.error('[Recordings] Error updating programs:', error);
            return {
                error: error instanceof Error ? error.message : 'Update failed',
                success: false,
            };
        }
    }
);

async function isRecordingFileMissing(filePath: string): Promise<boolean> {
    const availability = await getDownloadFileAvailabilityWithTimeoutAsync({
        filePath,
        status: 'completed',
    });
    return availability === 'missing';
}

ipcMain.handle('RECORDINGS_REVEAL_FILE', async (_event, filePath: string) => {
    if (
        !(await isManagedRecordingFile(filePath)) ||
        (await isRecordingFileMissing(filePath))
    ) {
        return { error: 'File not found', success: false };
    }
    shell.showItemInFolder(filePath);
    return { success: true };
});

ipcMain.handle('RECORDINGS_PLAY_FILE', async (_event, filePath: string) => {
    if (
        !(await isManagedRecordingFile(filePath)) ||
        (await isRecordingFileMissing(filePath))
    ) {
        return { error: 'File not found', success: false };
    }
    const error = await shell.openPath(filePath);
    if (!error) {
        return { success: true };
    }
    return (await isRecordingFileMissing(filePath))
        ? { error: 'File not found', success: false }
        : { error, success: false };
});
