import type { ChannelDrm } from './channel-drm.interface';
import type { RecordingStartMetadata } from './recording-metadata.interface';

export const DVR_RECORDER_KINDS = [
    'mpv',
    'dvr-manual',
    'dvr-scheduled',
] as const;

export type DvrRecorderKind = (typeof DVR_RECORDER_KINDS)[number];

export const DVR_ERROR_CODES = {
    INVALID_RECORDING_FOLDER: 'DVR_INVALID_RECORDING_FOLDER',
    UNSUPPORTED_STREAM_FORMAT: 'DVR_UNSUPPORTED_STREAM_FORMAT',
    FFMPEG_REQUIRED: 'DVR_FFMPEG_REQUIRED',
    DRM_NOT_SUPPORTED: 'DVR_DRM_NOT_SUPPORTED',
    MISSED_SCHEDULE: 'DVR_MISSED_SCHEDULE',
    PLAYLIST_NOT_FOUND: 'DVR_PLAYLIST_NOT_FOUND',
    STREAM_UNREACHABLE: 'DVR_STREAM_UNREACHABLE',
    WRITE_FAILED: 'DVR_WRITE_FAILED',
    SCHEDULE_INVALID_RANGE: 'DVR_SCHEDULE_INVALID_RANGE',
} as const;

export type DvrErrorCode =
    (typeof DVR_ERROR_CODES)[keyof typeof DVR_ERROR_CODES];

export const STORED_HEADER_ALLOWLIST = [
    'User-Agent',
    'Origin',
    'Referer',
] as const;

export type StoredHeaderName = (typeof STORED_HEADER_ALLOWLIST)[number];

export type DvrScheduledSourceRef =
    | {
          sourceType: 'm3u';
          playlistId: string;
          channelId?: string;
          streamUrl: string;
      }
    | {
          sourceType: 'xtream';
          playlistId: string;
          xtreamId: number;
          streamFormat: 'ts' | 'm3u8' | 'auto';
      }
    | {
          sourceType: 'stalker';
          playlistId: string;
          channelId?: string;
          cmd: string;
          useHttpTmpLink?: number | boolean | string;
          useLoadBalancing?: number | boolean | string;
      };

export interface DvrStartRecordingPayload {
    streamUrl: string;
    fallbackStreamUrl?: string;
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
    directory?: string;
    ffmpegPath?: string;
    drm?: ChannelDrm;
    title: string;
    metadata?: RecordingStartMetadata;
    sourceItemKey?: string;
}

export interface DvrScheduleRecordingPayload {
    scheduledStart: string;
    scheduledStop: string;
    directory?: string;
    metadata: RecordingStartMetadata;
    source: DvrScheduledSourceRef;
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
}

export interface DvrStartRecordingResult {
    success: boolean;
    id?: number;
    filePath?: string;
    error?: string;
    errorCode?: DvrErrorCode;
}

export interface DvrScheduleRecordingResult {
    success: boolean;
    id?: number;
    error?: string;
    errorCode?: DvrErrorCode;
    reason?: 'already-scheduled';
}

export interface DvrCloseConfirmRequest {
    requestId: number;
    activeCount: number;
    scheduledCount: number;
    intent: 'close' | 'quit';
}

export interface DvrCloseConfirmResponse {
    requestId: number;
    confirmed: boolean;
}
