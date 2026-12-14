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

async function cancelStalkerDvrRecording(
    recordingId: number | undefined,
    recordingsService: StalkerDvrActivationInput['recordingsService'],
    notifications: StalkerDvrActivationInput['notifications']
): Promise<void> {
    if (recordingId == null) return;
    const result = await recordingsService.stopRecording(recordingId);
    if (!result.success) {
        notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
    }
}

function firstNonEmptyString(...values: (string | null | undefined)[]): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) return trimmed;
    }
    return undefined;
}

function buildStalkerScheduleMetadata(
    input: StalkerDvrActivationInput,
    item: StalkerVodSource & { id: string | number; cmd: string },
    playlist: PlaylistMeta
): RecordingStartMetadata {
    const { recordingMetadata, channelLogo, event } = input;
    const channelName =
        firstNonEmptyString(
            recordingMetadata?.channelName,
            item.o_name,
            item.name
        ) ?? 'Live TV';
    const epgChannelId =
        recordingMetadata?.epgChannelId ??
        buildStalkerEpgMappingKey(playlist._id, String(item.id));
    const sourceItemKey = recordingMetadata?.sourceItemKey;

    return {
        channelName,
        channelLogoUrl: firstNonEmptyString(
            recordingMetadata?.channelLogoUrl,
            channelLogo,
            item.logo
        ),
        playlistId: playlist._id,
        playlistName: firstNonEmptyString(
            recordingMetadata?.playlistName,
            playlistDisplayLabel(playlist.title)
        ),
        sourceType: 'stalker',
        epgChannelId,
        ...(sourceItemKey ? { sourceItemKey } : {}),
        currentProgram: buildDvrProgramSnapshot(event.program),
    };
}

function buildStalkerSchedulePayload(
    input: StalkerDvrActivationInput,
    item: StalkerVodSource & { id: string | number; cmd: string },
    playlist: PlaylistMeta,
    boundaries: NonNullable<ReturnType<typeof getDvrScheduleBoundaries>>
): DvrScheduleRecordingPayload {
    const channelId = normalizeStalkerEntityId(item.id) || String(item.id);
    const useHttpTmpLink = normalizeStalkerLinkFlag(item.use_http_tmp_link);
    const useLoadBalancing = normalizeStalkerLinkFlag(item.use_load_balancing);

    return {
        scheduledStart: boundaries.scheduledStart,
        scheduledStop: boundaries.scheduledStop,
        directory: input.recordingFolder,
        metadata: buildStalkerScheduleMetadata(input, item, playlist),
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
}

function notifyStalkerScheduleResult(
    result: Awaited<
        ReturnType<StalkerDvrActivationInput['recordingsService']['scheduleDvrRecording']>
    >,
    notifications: StalkerDvrActivationInput['notifications']
): void {
    if (result.success) {
        notifications.success('EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS');
    } else if (result.reason === 'already-scheduled') {
        notifications.info('EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS');
    } else if (result.errorCode) {
        notifications.error(`RECORDINGS.ERRORS.${result.errorCode}`);
    } else {
        notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
    }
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
        recordingsService,
        notifications,
    } = input;

    if (event.type === 'cancel-dvr') {
        await cancelStalkerDvrRecording(
            event.recordingId,
            recordingsService,
            notifications
        );
        return;
    }

    if (event.type !== 'schedule-dvr') return;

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

    const result = await recordingsService.scheduleDvrRecording(
        buildStalkerSchedulePayload(input, item, playlist, boundaries)
    );
    notifyStalkerScheduleResult(result, notifications);
}
