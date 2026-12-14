import {
    DVR_ERROR_CODES,
    DVR_SELECT_FFMPEG_PATH,
    RECORDINGS_SCHEDULE_DVR,
    RECORDINGS_START_DVR,
    type DvrScheduleRecordingPayload,
    type DvrStartRecordingPayload,
    type ElectronRecordingItem,
} from '@iptvnator/shared/interfaces';
import { dialog, ipcMain } from 'electron';
import { stat } from 'node:fs/promises';
import type * as schema from '../../database/schema';
import { DvrError, redactDvrErrorMessage } from '../../services/dvr-channel-key';
import { dvrSchedulerService } from '../../services/dvr-scheduler.service';
import { dvrService } from '../../services/dvr.service';
import { getDownloadFileAvailabilityWithTimeoutAsync } from './download-file-availability';
import { decodeRecordingPrograms } from './recording-programs';

type RecordingRow = schema.Recording;

const LIVE_SIZE_PROBE_TIMEOUT_MS = 1_000;
const inFlightSizeProbes = new Map<string, Promise<number | null>>();

function probeLiveFileSize(filePath: string): Promise<number | null> {
    const existing = inFlightSizeProbes.get(filePath);
    if (existing) {
        return existing;
    }
    const probe = stat(filePath).then(
        (stats) => (stats.isFile() ? stats.size : null),
        () => null
    );
    inFlightSizeProbes.set(filePath, probe);
    const clear = () => {
        if (inFlightSizeProbes.get(filePath) === probe) {
            inFlightSizeProbes.delete(filePath);
        }
    };
    void probe.then(clear, clear);
    return probe;
}

async function liveFileSizeBytes(
    filePath: string
): Promise<number | null> {
    if (!filePath) return null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), LIVE_SIZE_PROBE_TIMEOUT_MS);
    });
    try {
        return await Promise.race([probeLiveFileSize(filePath), timedOut]);
    } finally {
        if (timeout !== undefined) clearTimeout(timeout);
    }
}

function mapRecordingOptionalFields(row: RecordingRow) {
    return {
        sessionId: row.sessionId ?? undefined,
        recorderKind: row.recorderKind ?? 'mpv',
        channelLogoUrl: row.channelLogoUrl ?? undefined,
        playlistId: row.playlistId ?? undefined,
        playlistName: row.playlistName ?? undefined,
        sourceType: row.sourceType ?? undefined,
        epgChannelId: row.epgChannelId ?? undefined,
        sourceItemKey: row.sourceItemKey ?? undefined,
    };
}

function mapRecordingProgramAndTiming(row: RecordingRow) {
    return {
        programTitle: row.programTitle ?? undefined,
        programDescription: row.programDescription ?? undefined,
        programStart: row.programStart ?? undefined,
        programStop: row.programStop ?? undefined,
        scheduledStart: row.scheduledStart ?? undefined,
        scheduledStop: row.scheduledStop ?? undefined,
        programs: decodeRecordingPrograms(row.programsJson),
        errorMessage: row.errorMessage ?? undefined,
        startedAt: row.startedAt,
        endedAt: row.endedAt ?? undefined,
        createdAt: row.createdAt ?? undefined,
        updatedAt: row.updatedAt ?? undefined,
    };
}

export async function decorateRecordingItem(
    row: RecordingRow
): Promise<ElectronRecordingItem> {
    const fileAvailability =
        row.status === 'scheduled'
            ? 'not-applicable'
            : await getDownloadFileAvailabilityWithTimeoutAsync({
                  filePath: row.filePath,
                  status:
                      row.status === 'completed' || row.status === 'interrupted'
                          ? 'completed'
                          : 'failed',
              });

    const fileSizeBytes =
        row.status === 'recording'
            ? ((await liveFileSizeBytes(row.filePath)) ?? undefined)
            : (row.fileSizeBytes ?? undefined);

    return {
        id: row.id,
        status: row.status,
        filePath: row.filePath,
        fileSizeBytes,
        channelName: row.channelName,
        ...mapRecordingOptionalFields(row),
        ...mapRecordingProgramAndTiming(row),
        fileAvailability,
    };
}

ipcMain.handle(
    RECORDINGS_START_DVR,
    async (_event, payload: DvrStartRecordingPayload) => {
        if (
            !payload ||
            typeof payload.streamUrl !== 'string' ||
            !payload.streamUrl.trim() ||
            typeof payload.title !== 'string'
        ) {
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.UNSUPPORTED_STREAM_FORMAT,
                error: 'Invalid DVR start payload',
            };
        }
        try {
            return await dvrService.startManualRecording(payload);
        } catch (error) {
            const safeError = redactDvrErrorMessage(error);
            console.error('[Recordings] Error starting DVR:', safeError);
            return {
                success: false,
                errorCode:
                    error instanceof DvrError
                        ? error.code
                        : DVR_ERROR_CODES.STREAM_UNREACHABLE,
                error: safeError,
            };
        }
    }
);

ipcMain.handle(DVR_SELECT_FFMPEG_PATH, async () => {
    const filters =
        process.platform === 'win32'
            ? [
                  { name: 'FFmpeg', extensions: ['exe'] },
                  { name: 'All Files', extensions: ['*'] },
              ]
            : undefined;
    const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile'],
        ...(filters ? { filters } : {}),
    });
    return canceled || filePaths.length === 0 ? null : filePaths[0];
});

ipcMain.handle(
    RECORDINGS_SCHEDULE_DVR,
    async (_event, payload: DvrScheduleRecordingPayload) => {
        if (
            !payload ||
            typeof payload.scheduledStart !== 'string' ||
            typeof payload.scheduledStop !== 'string' ||
            !payload.metadata?.channelName ||
            !payload.source?.sourceType
        ) {
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.SCHEDULE_INVALID_RANGE,
                error: 'Invalid DVR schedule payload',
            };
        }
        try {
            return await dvrSchedulerService.scheduleRecording(payload);
        } catch (error) {
            const safeError = redactDvrErrorMessage(error);
            console.error('[Recordings] Error scheduling DVR:', safeError);
            return {
                success: false,
                errorCode: DVR_ERROR_CODES.STREAM_UNREACHABLE,
                error: safeError,
            };
        }
    }
);
