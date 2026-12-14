import { computed, inject, Signal } from '@angular/core';
import { ResolvedLiveCollectionDetail } from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { RecordingsService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    Channel,
    DvrScheduleRecordingPayload,
    DvrScheduledSourceRef,
    playlistDisplayLabel,
    RecordingStartMetadata,
    ResolvedPortalPlayback,
    StalkerLinkFlagSource,
    STORED_HEADER_ALLOWLIST,
} from '@iptvnator/shared/interfaces';
import {
    buildDvrProgramSnapshot,
    EpgDvrContext,
    EpgProgramActivationEvent,
    getDvrScheduleBoundaries,
} from '@iptvnator/ui/epg';

export interface UnifiedLiveDvr {
    readonly available: Signal<boolean>;
    readonly context: Signal<EpgDvrContext | null>;
    handleProgramActivation(event: EpgProgramActivationEvent): Promise<void>;
}

export interface UnifiedLiveDvrActionContext {
    readonly activeItem: UnifiedCollectionItem | null;
    readonly activeDetail: ResolvedLiveCollectionDetail | null;
    readonly recordingMetadata: RecordingStartMetadata | null;
    readonly isRadioSelection: boolean;
    readonly offsetMinutes: number;
    readonly streamFormat?: unknown;
    readonly recordingFolder?: string;
    readonly recordingsService: Partial<RecordingsService> | null | undefined;
    readonly notifications: Pick<NotificationService, 'success' | 'info' | 'error'>;
}

export interface UnifiedLiveDvrOptions {
    readonly activeItem: Signal<UnifiedCollectionItem | null>;
    readonly activeDetail: Signal<ResolvedLiveCollectionDetail | null>;
    readonly recordingMetadata: Signal<RecordingStartMetadata | null>;
    readonly isRadioSelection: Signal<boolean>;
    readonly epgOffsetMinutes: Signal<number>;
}

type AllowlistedHeaderName = (typeof STORED_HEADER_ALLOWLIST)[number];
type StalkerItemWithCmd = StalkerLinkFlagSource & { cmd?: unknown };

function sanitizeHeaderValue(value: string | null | undefined): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    // eslint-disable-next-line no-control-regex
    return !trimmed || /[\u0000-\u001f\u007f]/.test(trimmed) ? undefined : trimmed;
}

function readHeaderCaseInsensitive(
    headers: Record<string, string> | undefined,
    name: AllowlistedHeaderName
): string | undefined {
    if (!headers) return undefined;
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.trim().toLowerCase() === target) return sanitizeHeaderValue(value);
    }
    return undefined;
}

function resolveDvrHeaderPair(
    playback: ResolvedPortalPlayback | null | undefined,
    channel: Channel | null | undefined,
    spec: {
        name: AllowlistedHeaderName;
        playbackValue?: string | null;
        channelValue?: string | null;
    }
): string | undefined {
    return (
        readHeaderCaseInsensitive(playback?.headers, spec.name) ??
        sanitizeHeaderValue(spec.playbackValue) ??
        sanitizeHeaderValue(spec.channelValue)
    );
}

export function extractAllowlistedDvrHeaders(
    playback: ResolvedPortalPlayback | null | undefined,
    channel?: Channel | null
): Pick<DvrScheduleRecordingPayload, 'headers' | 'userAgent' | 'origin' | 'referer'> {
    const userAgent = resolveDvrHeaderPair(playback, channel, {
        name: 'User-Agent',
        playbackValue: playback?.userAgent,
        channelValue: channel?.http?.['user-agent'],
    });
    const origin = resolveDvrHeaderPair(playback, channel, {
        name: 'Origin',
        playbackValue: playback?.origin,
        channelValue: channel?.http?.origin,
    });
    const referer = resolveDvrHeaderPair(playback, channel, {
        name: 'Referer',
        playbackValue: playback?.referer,
        channelValue: channel?.http?.referrer,
    });

    const headers: Record<string, string> = {};
    if (userAgent) headers['User-Agent'] = userAgent;
    if (origin) headers['Origin'] = origin;
    if (referer) headers['Referer'] = referer;

    return {
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(userAgent ? { userAgent } : {}),
        ...(origin ? { origin } : {}),
        ...(referer ? { referer } : {}),
    };
}

function normalizeXtreamStreamFormat(value: unknown): 'ts' | 'm3u8' | 'auto' {
    return value === 'ts' || value === 'm3u8' || value === 'auto' ? value : 'auto';
}

function buildM3uLiveDvrSource(
    playlistId: string,
    item: UnifiedCollectionItem,
    detail: ResolvedLiveCollectionDetail
): DvrScheduledSourceRef | null {
    const streamUrl =
        detail.channel?.url?.trim() ||
        item.streamUrl?.trim() ||
        detail.playback?.streamUrl?.trim() ||
        '';
    if (!streamUrl) return null;
    const channelId = item.channelId?.trim() || detail.channel?.id?.trim() || undefined;
    return { sourceType: 'm3u', playlistId, ...(channelId ? { channelId } : {}), streamUrl };
}

function buildXtreamLiveDvrSource(
    playlistId: string,
    item: UnifiedCollectionItem,
    streamFormat?: unknown
): DvrScheduledSourceRef | null {
    const xtreamId = Number(item.xtreamId);
    if (!Number.isFinite(xtreamId) || xtreamId <= 0) return null;
    return {
        sourceType: 'xtream',
        playlistId,
        xtreamId,
        streamFormat: normalizeXtreamStreamFormat(streamFormat),
    };
}

function buildStalkerLiveDvrSource(
    playlistId: string,
    item: UnifiedCollectionItem
): DvrScheduledSourceRef | null {
    const stalkerItem = item.stalkerItem as StalkerItemWithCmd | undefined;
    const cmd =
        item.stalkerCmd?.trim() ||
        (typeof stalkerItem?.cmd === 'string' ? stalkerItem.cmd.trim() : '');
    if (!cmd) return null;
    const rawId = item.stalkerId != null ? String(item.stalkerId).trim() : '';
    const useHttpTmpLink = stalkerItem?.use_http_tmp_link as
        | number
        | boolean
        | string
        | undefined;
    const useLoadBalancing = stalkerItem?.use_load_balancing as
        | number
        | boolean
        | string
        | undefined;
    return {
        sourceType: 'stalker',
        playlistId,
        ...(rawId ? { channelId: rawId } : {}),
        cmd,
        ...(useHttpTmpLink !== undefined && useHttpTmpLink !== null ? { useHttpTmpLink } : {}),
        ...(useLoadBalancing !== undefined && useLoadBalancing !== null
            ? { useLoadBalancing }
            : {}),
    };
}

export function buildUnifiedLiveDvrSource(
    item: UnifiedCollectionItem | null | undefined,
    detail: ResolvedLiveCollectionDetail | null | undefined,
    streamFormat?: unknown
): DvrScheduledSourceRef | null {
    if (!item || !detail || item.radio === 'true' || detail.channel?.radio === 'true') {
        return null;
    }
    const playlistId = item.playlistId?.trim();
    if (!playlistId) return null;

    if (item.sourceType === 'm3u') {
        return buildM3uLiveDvrSource(playlistId, item, detail);
    }
    if (item.sourceType === 'xtream') {
        return buildXtreamLiveDvrSource(playlistId, item, streamFormat);
    }
    return buildStalkerLiveDvrSource(playlistId, item);
}

async function cancelUnifiedLiveRecording(
    recordingId: number | undefined,
    recordingsService: Partial<RecordingsService>,
    notifications: UnifiedLiveDvrActionContext['notifications']
): Promise<void> {
    if (recordingId == null || !recordingsService.stopRecording) return;
    try {
        const result = await recordingsService.stopRecording(recordingId);
        if (!result.success) notifications.error('DOWNLOADS.ACTION_FAILED');
    } catch {
        notifications.error('DOWNLOADS.ACTION_FAILED');
    }
}

function buildUnifiedLiveScheduleMetadata(
    context: UnifiedLiveDvrActionContext,
    event: EpgProgramActivationEvent
): RecordingStartMetadata {
    const item = context.activeItem as UnifiedCollectionItem;
    const baseMeta = context.recordingMetadata;
    return {
        channelName: baseMeta?.channelName ?? (item.name?.trim() || 'Live TV'),
        channelLogoUrl: baseMeta?.channelLogoUrl ?? (item.logo?.trim() || undefined),
        playlistId: baseMeta?.playlistId ?? item.playlistId,
        playlistName:
            baseMeta?.playlistName ?? (playlistDisplayLabel(item.playlistName) || undefined),
        sourceType: baseMeta?.sourceType ?? item.sourceType,
        epgChannelId: baseMeta?.epgChannelId,
        sourceItemKey: baseMeta?.sourceItemKey ?? item.uid,
        currentProgram: buildDvrProgramSnapshot(event.program),
    };
}

async function submitUnifiedScheduleRequest(
    scheduleDvrRecording: NonNullable<Partial<RecordingsService>['scheduleDvrRecording']>,
    payload: DvrScheduleRecordingPayload,
    notifications: UnifiedLiveDvrActionContext['notifications']
): Promise<void> {
    try {
        const result = await scheduleDvrRecording(payload);
        if (result.success) {
            notifications.success('EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS');
        } else if (result.reason === 'already-scheduled') {
            notifications.info('EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS');
        } else if (result.errorCode) {
            notifications.error(`RECORDINGS.ERRORS.${result.errorCode}`);
        } else {
            notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        }
    } catch {
        notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
    }
}

export async function handleUnifiedLiveDvrAction(
    event: EpgProgramActivationEvent,
    context: UnifiedLiveDvrActionContext
): Promise<void> {
    const { recordingsService, notifications } = context;
    if (!recordingsService?.supportsDvr?.()) return;

    if (event.type === 'cancel-dvr') {
        await cancelUnifiedLiveRecording(event.recordingId, recordingsService, notifications);
        return;
    }

    if (
        event.type !== 'schedule-dvr' ||
        context.isRadioSelection ||
        !context.activeItem ||
        !context.activeDetail ||
        !recordingsService.scheduleDvrRecording
    ) {
        return;
    }

    const source = buildUnifiedLiveDvrSource(
        context.activeItem,
        context.activeDetail,
        context.streamFormat
    );
    if (!source) return;

    const boundaries = getDvrScheduleBoundaries(event.program, context.offsetMinutes);
    if (!boundaries || boundaries.stopMs <= Date.now()) {
        notifications.error('RECORDINGS.ERRORS.DVR_SCHEDULE_INVALID_RANGE');
        return;
    }

    const directory = context.recordingFolder?.trim();
    await submitUnifiedScheduleRequest(
        recordingsService.scheduleDvrRecording,
        {
            scheduledStart: boundaries.scheduledStart,
            scheduledStop: boundaries.scheduledStop,
            ...(directory ? { directory } : {}),
            metadata: buildUnifiedLiveScheduleMetadata(context, event),
            source,
            ...extractAllowlistedDvrHeaders(
                context.activeDetail.playback,
                context.activeDetail.channel
            ),
        },
        notifications
    );
}

/**
 * DVR scheduling and cancellation for the unified live tab across M3U,
 * Xtream, and Stalker channels. Must run in an injection context.
 */
export function createUnifiedLiveDvr(options: UnifiedLiveDvrOptions): UnifiedLiveDvr {
    const recordingsService = inject(RecordingsService, { optional: true });
    const settingsStore = inject(SettingsStore);
    const notifications = inject(NotificationService);

    const source = computed<DvrScheduledSourceRef | null>(() => {
        const item = options.activeItem();
        const detail = options.activeDetail();
        if (!item || !detail || options.isRadioSelection()) return null;
        return buildUnifiedLiveDvrSource(item, detail, settingsStore.streamFormat?.());
    });

    const available = computed(
        () => Boolean(recordingsService?.supportsDvr?.()) && source() !== null
    );

    const context = computed<EpgDvrContext | null>(() => {
        if (!available()) return null;
        const item = options.activeItem();
        const meta = options.recordingMetadata();
        if (!item) return null;
        return {
            playlistId: meta?.playlistId ?? item.playlistId ?? null,
            epgChannelId: meta?.epgChannelId ?? null,
            sourceItemKey: meta?.sourceItemKey ?? item.uid ?? null,
            channelName: meta?.channelName ?? (item.name?.trim() || null),
        };
    });

    return {
        available,
        context,
        handleProgramActivation(event: EpgProgramActivationEvent): Promise<void> {
            return handleUnifiedLiveDvrAction(event, {
                activeItem: options.activeItem(),
                activeDetail: options.activeDetail(),
                recordingMetadata: options.recordingMetadata(),
                isRadioSelection: options.isRadioSelection(),
                offsetMinutes: options.epgOffsetMinutes(),
                streamFormat: settingsStore.streamFormat?.(),
                recordingFolder:
                    settingsStore.getRecordingFolder?.() ??
                    settingsStore.recordingFolder?.(),
                recordingsService,
                notifications,
            });
        },
    };
}
