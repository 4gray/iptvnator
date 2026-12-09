import type { NotificationService } from '@iptvnator/services';
import type { RecordingsService } from '@iptvnator/services';
import {
    buildStalkerEpgMappingKey,
    DVR_ERROR_CODES,
    type DvrScheduleRecordingPayload,
    type PlaylistMeta,
    playlistDisplayLabel,
    type RecordingStartMetadata,
} from '@iptvnator/shared/interfaces';
import {
    buildDvrProgramSnapshot,
    type EpgDvrContext,
    type EpgProgramActivationEvent,
    getDvrScheduleBoundaries,
} from '@iptvnator/ui/epg';
import {
    normalizeStalkerEntityId,
    type StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';

export interface StalkerDvrContextInput {
    readonly item: StalkerVodSource | null | undefined;
    readonly playlist: PlaylistMeta | null | undefined;
    readonly isRadioMode: boolean;
    readonly recordingMetadata?: RecordingStartMetadata | null;
}

export interface StalkerDvrActivationInput {
    readonly event: EpgProgramActivationEvent;
    readonly item: StalkerVodSource | null | undefined;
    readonly playlist: PlaylistMeta | null | undefined;
    readonly isRadioMode: boolean;
    readonly offsetMinutes: number;
    readonly recordingFolder: string;
    readonly recordingMetadata: RecordingStartMetadata | null;
    readonly channelLogo?: string;
    readonly recordingsService: Pick<
        RecordingsService,
        'scheduleDvrRecording' | 'stopRecording' | 'supportsDvr'
    >;
    readonly notifications: Pick<
        NotificationService,
        'success' | 'info' | 'error'
    >;
}

function trimHeaderValue(
    value: string | null | undefined
): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const trimmed = value.trim();
    // eslint-disable-next-line no-control-regex
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
        return undefined;
    }
    return trimmed;
}

function normalizeStalkerLinkFlag(
    value: unknown
): number | boolean | string | undefined {
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'string'
    ) {
        return value;
    }
    return undefined;
}

function hasValidChannelIdentity(
    item: StalkerVodSource | null | undefined
): item is StalkerVodSource & { id: string | number; cmd: string } {
    return (
        item !== null &&
        item !== undefined &&
        item.id !== undefined &&
        item.id !== null &&
        String(item.id).trim() !== '' &&
        Boolean(item.cmd?.trim())
    );
}

/**
 * Extracts only non-secret allowlisted HTTP headers from a Stalker playlist
 * (`User-Agent`, `Origin`, `Referer`). Credentials, tokens, and `Cookie` /
 * `Authorization` headers are never included.
 */
export function resolveStalkerDvrHeaders(
    playlist: PlaylistMeta | null | undefined
): Pick<
    DvrScheduleRecordingPayload,
    'headers' | 'userAgent' | 'origin' | 'referer'
> {
    const userAgent = trimHeaderValue(playlist?.userAgent);
    const origin = trimHeaderValue(playlist?.origin);
    const referer = trimHeaderValue(playlist?.referrer);
    const headers: Record<string, string> = {};

    if (userAgent) {
        headers['User-Agent'] = userAgent;
    }
    if (origin) {
        headers['Origin'] = origin;
    }
    if (referer) {
        headers['Referer'] = referer;
    }

    return {
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(userAgent ? { userAgent } : {}),
        ...(origin ? { origin } : {}),
        ...(referer ? { referer } : {}),
    };
}

/**
 * Builds the `EpgDvrContext` for the currently selected Stalker ITV channel,
 * aligned with `recordingMetadata()`'s `playlistId`, `epgChannelId`,
 * `sourceItemKey`, and `channelName`.
 */
export function buildStalkerEpgDvrContext(
    input: StalkerDvrContextInput
): EpgDvrContext | null {
    const { item, playlist, isRadioMode, recordingMetadata } = input;
    if (isRadioMode || !playlist?._id || !hasValidChannelIdentity(item)) {
        return null;
    }

    const channelId = normalizeStalkerEntityId(item.id);
    if (!channelId) {
        return null;
    }

    return {
        playlistId: playlist._id,
        epgChannelId:
            recordingMetadata?.epgChannelId ??
            buildStalkerEpgMappingKey(playlist._id, String(item.id)),
        sourceItemKey: recordingMetadata?.sourceItemKey,
        channelName:
            recordingMetadata?.channelName ??
            (item.o_name?.trim() || item.name?.trim() || 'Live TV'),
    };
}

/**
 * Handles `schedule-dvr` and `cancel-dvr` activations emitted by Stalker's
 * `<app-epg-list-view>` and `<app-epg-timeline>`.
 */
export async function handleStalkerEpgProgramActivation(
    input: StalkerDvrActivationInput
): Promise<void> {
    const {
        event,
        item,
        playlist,
        isRadioMode,
        offsetMinutes,
        recordingFolder,
        recordingMetadata,
        channelLogo,
        recordingsService,
        notifications,
    } = input;

    if (event.type === 'cancel-dvr') {
        if (event.recordingId == null) {
            return;
        }
        const result = await recordingsService.stopRecording(event.recordingId);
        if (!result.success) {
            notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        }
        return;
    }

    if (event.type !== 'schedule-dvr') {
        return;
    }

    if (
        !recordingsService.supportsDvr() ||
        isRadioMode ||
        !playlist?._id ||
        !hasValidChannelIdentity(item)
    ) {
        notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return;
    }

    const boundaries = getDvrScheduleBoundaries(event.program, offsetMinutes);
    if (!boundaries) {
        notifications.error(
            `RECORDINGS.ERRORS.${DVR_ERROR_CODES.SCHEDULE_INVALID_RANGE}`
        );
        return;
    }

    const channelId = normalizeStalkerEntityId(item.id) || String(item.id);
    const channelName =
        recordingMetadata?.channelName?.trim() ||
        item.o_name?.trim() ||
        item.name?.trim() ||
        'Live TV';
    const epgChannelId =
        recordingMetadata?.epgChannelId ??
        buildStalkerEpgMappingKey(playlist._id, String(item.id));
    const useHttpTmpLink = normalizeStalkerLinkFlag(item.use_http_tmp_link);
    const useLoadBalancing = normalizeStalkerLinkFlag(item.use_load_balancing);

    const metadata: RecordingStartMetadata = {
        channelName,
        channelLogoUrl:
            recordingMetadata?.channelLogoUrl ||
            channelLogo?.trim() ||
            item.logo?.trim() ||
            undefined,
        playlistId: playlist._id,
        playlistName:
            recordingMetadata?.playlistName ??
            (playlistDisplayLabel(playlist.title) || undefined),
        sourceType: 'stalker',
        epgChannelId,
        ...(recordingMetadata?.sourceItemKey
            ? { sourceItemKey: recordingMetadata.sourceItemKey }
            : {}),
        currentProgram: buildDvrProgramSnapshot(event.program),
    };

    const payload: DvrScheduleRecordingPayload = {
        scheduledStart: boundaries.scheduledStart,
        scheduledStop: boundaries.scheduledStop,
        directory: recordingFolder,
        metadata,
        source: {
            sourceType: 'stalker',
            playlistId: playlist._id,
            channelId,
            cmd: item.cmd.trim(),
            ...(useHttpTmpLink !== undefined ? { useHttpTmpLink } : {}),
            ...(useLoadBalancing !== undefined ? { useLoadBalancing } : {}),
        },
        ...resolveStalkerDvrHeaders(playlist),
    };

    const result = await recordingsService.scheduleDvrRecording(payload);
    if (result.success) {
        notifications.success('EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS');
        return;
    }
    if (result.reason === 'already-scheduled') {
        notifications.info('EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS');
        return;
    }
    if (result.errorCode) {
        notifications.error(`RECORDINGS.ERRORS.${result.errorCode}`);
        return;
    }
    notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
}
