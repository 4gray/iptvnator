import { inject } from '@angular/core';
import { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import { RecordingsService, SettingsStore } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    buildXtreamEpgMappingKey,
    type DvrScheduleRecordingPayload,
    type DvrScheduleRecordingResult,
    type ElectronBridgeErrorResult,
    type EpgItem,
    type EpgProgram,
    playlistDisplayLabel,
    type RecordingStartMetadata,
    toRecordingProgramSnapshot,
    type XtreamLiveStreamFormat,
} from '@iptvnator/shared/interfaces';
import {
    buildDvrProgramSnapshot,
    type EpgDvrContext,
    type EpgGuideChannel,
    type EpgGuideDvr,
    type EpgProgramActivationEvent,
    findProgramDvrMatch,
    getDvrScheduleBoundaries,
} from '@iptvnator/ui/epg';
import { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

export interface XtreamDvrActionServices {
    readonly recordings: RecordingsService;
    readonly notifications: NotificationService;
    readonly directory: () => string;
    readonly offsetMinutes: () => number;
    readonly streamFormat: () => string | undefined;
}

export interface XtreamGuideDvrOptions extends XtreamDvrActionServices {
    readonly playlist: () => XtreamPlaylistData | null | undefined;
    readonly resolve: (
        channel: EpgGuideChannel
    ) => XtreamLiveChannelItem | undefined;
}

export function resolveXtreamChannelName(item: XtreamLiveChannelItem): string {
    return item.title?.trim() || item.name?.trim() || 'Live TV';
}

export function resolveXtreamChannelLogo(
    item: XtreamLiveChannelItem
): string | undefined {
    return item.poster_url?.trim() || item.stream_icon?.trim() || undefined;
}

export function buildXtreamRecordingMetadata(
    playlist: XtreamPlaylistData | null | undefined,
    item: XtreamLiveChannelItem,
    program: EpgItem | null | undefined
): RecordingStartMetadata {
    return {
        channelName: resolveXtreamChannelName(item),
        channelLogoUrl: resolveXtreamChannelLogo(item),
        playlistId: playlist?.id,
        playlistName:
            playlistDisplayLabel(playlist?.name ?? playlist?.title) ||
            undefined,
        sourceType: 'xtream',
        epgChannelId: playlist
            ? buildXtreamEpgMappingKey(playlist.id, item.xtream_id)
            : undefined,
        currentProgram: program
            ? toRecordingProgramSnapshot({
                  title: program.title,
                  description: program.description,
                  start: program.start,
                  stop: program.stop ?? program.end,
              })
            : undefined,
    };
}

export function buildXtreamDvrContext(
    playlist: Pick<XtreamPlaylistData, 'id'> | null | undefined,
    item: XtreamLiveChannelItem | null | undefined
): EpgDvrContext | null {
    if (!playlist?.id || !item?.xtream_id) {
        return null;
    }
    return {
        playlistId: playlist.id,
        epgChannelId: buildXtreamEpgMappingKey(playlist.id, item.xtream_id),
        sourceItemKey: undefined,
        channelName: resolveXtreamChannelName(item),
    };
}

export function resolveXtreamDvrStreamFormat(
    requestedFormat: string | null | undefined,
    allowedOutputFormats?: readonly string[]
): XtreamLiveStreamFormat {
    const requested = (requestedFormat ?? '').trim().toLowerCase();
    const allowed = allowedOutputFormats
        ?.map((format) => format.trim().toLowerCase())
        .filter(Boolean);

    if (requested === 'ts' || requested === 'm3u8') {
        if (allowed?.length && !allowed.includes(requested)) {
            if (allowed.includes('m3u8') && allowed.includes('ts')) {
                return 'auto';
            }
            if (allowed.includes('m3u8')) {
                return 'm3u8';
            }
            if (allowed.includes('ts')) {
                return 'ts';
            }
        }
        return requested;
    }

    if (allowed?.length) {
        const hasM3u8 = allowed.includes('m3u8');
        const hasTs = allowed.includes('ts');
        if (hasM3u8 && !hasTs) {
            return 'm3u8';
        }
        if (hasTs && !hasM3u8) {
            return 'ts';
        }
    }

    return 'auto';
}

export function buildXtreamAllowlistedDvrHeaders(
    playlist:
        | Pick<XtreamPlaylistData, 'userAgent' | 'origin' | 'referrer'>
        | null
        | undefined
): Record<string, string> | undefined {
    const headers: Record<string, string> = {};
    const userAgent = playlist?.userAgent?.trim();
    const origin = playlist?.origin?.trim();
    const referer = playlist?.referrer?.trim();
    if (userAgent) {
        headers['User-Agent'] = userAgent;
    }
    if (origin) {
        headers['Origin'] = origin;
    }
    if (referer) {
        headers['Referer'] = referer;
    }
    return Object.keys(headers).length > 0 ? headers : undefined;
}

export function buildXtreamSchedulePayload(
    playlist: XtreamPlaylistData | null | undefined,
    item: XtreamLiveChannelItem | null | undefined,
    program: EpgProgram,
    options: {
        readonly directory: string;
        readonly offsetMinutes: number;
        readonly streamFormat: string | undefined;
    }
): DvrScheduleRecordingPayload | null {
    if (!playlist?.id || !item?.xtream_id) {
        return null;
    }
    const boundaries = getDvrScheduleBoundaries(program, options.offsetMinutes);
    if (!boundaries) {
        return null;
    }
    const headers = buildXtreamAllowlistedDvrHeaders(playlist);
    const streamFormat = resolveXtreamDvrStreamFormat(
        options.streamFormat,
        playlist.allowedOutputFormats
    );
    return {
        scheduledStart: boundaries.scheduledStart,
        scheduledStop: boundaries.scheduledStop,
        directory: options.directory,
        metadata: {
            channelName: resolveXtreamChannelName(item),
            channelLogoUrl: resolveXtreamChannelLogo(item),
            playlistId: playlist.id,
            playlistName:
                playlistDisplayLabel(playlist.name ?? playlist.title) ||
                undefined,
            sourceType: 'xtream',
            epgChannelId: buildXtreamEpgMappingKey(playlist.id, item.xtream_id),
            currentProgram: buildDvrProgramSnapshot(program),
        },
        source: {
            sourceType: 'xtream',
            playlistId: playlist.id,
            xtreamId: item.xtream_id,
            streamFormat,
        },
        ...(headers ? { headers } : {}),
    };
}

export async function scheduleXtreamDvrRecording(
    playlist: XtreamPlaylistData | null | undefined,
    item: XtreamLiveChannelItem | null | undefined,
    program: EpgProgram,
    services: XtreamDvrActionServices
): Promise<DvrScheduleRecordingResult | null> {
    if (!services.recordings.supportsDvr()) {
        return null;
    }
    const payload = buildXtreamSchedulePayload(playlist, item, program, {
        directory: services.directory(),
        offsetMinutes: services.offsetMinutes(),
        streamFormat: services.streamFormat(),
    });
    if (!payload) {
        services.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return null;
    }

    let result: DvrScheduleRecordingResult;
    try {
        result = await services.recordings.scheduleDvrRecording(payload);
    } catch {
        services.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return { success: false };
    }

    if (result.success) {
        services.notifications.success('EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS');
    } else if (result.reason === 'already-scheduled') {
        services.notifications.info(
            'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS'
        );
    } else if (result.errorCode) {
        services.notifications.error(`RECORDINGS.ERRORS.${result.errorCode}`);
    } else {
        services.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
    }
    return result;
}

export async function cancelXtreamDvrRecording(
    recordingId: number | null | undefined,
    recordings: RecordingsService,
    notifications?: NotificationService
): Promise<ElectronBridgeErrorResult | null> {
    if (recordingId == null || !recordings.supportsDvr()) {
        return null;
    }
    const result = await recordings.stopRecording(recordingId);
    if (!result.success) {
        notifications?.error('EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP');
    }
    return result;
}

export async function activateXtreamDvrAction(
    event: EpgProgramActivationEvent,
    playlist: XtreamPlaylistData | null | undefined,
    item: XtreamLiveChannelItem | null | undefined,
    services: XtreamDvrActionServices
): Promise<void> {
    if (event.type === 'cancel-dvr') {
        await cancelXtreamDvrRecording(
            event.recordingId,
            services.recordings,
            services.notifications
        );
        return;
    }
    if (event.type === 'schedule-dvr') {
        await scheduleXtreamDvrRecording(
            playlist,
            item,
            event.program,
            services
        );
    }
}

export function createXtreamGuideDvr(
    options: XtreamGuideDvrOptions
): EpgGuideDvr {
    return {
        canSchedule: (channel, program) => {
            if (!options.recordings.supportsDvr()) {
                return false;
            }
            const playlist = options.playlist();
            const item = options.resolve(channel);
            if (!playlist?.id || !item?.xtream_id) {
                return false;
            }
            const boundaries = getDvrScheduleBoundaries(
                program,
                options.offsetMinutes()
            );
            return Boolean(boundaries && boundaries.stopMs > Date.now());
        },
        schedule: (channel, program) =>
            scheduleXtreamDvrRecording(
                options.playlist(),
                options.resolve(channel),
                program,
                options
            ),
        cancel: (recordingId) =>
            cancelXtreamDvrRecording(
                recordingId,
                options.recordings,
                options.notifications
            ),
        findRecordingId: (channel, program) => {
            if (!options.recordings.supportsDvr()) {
                return null;
            }
            const context = buildXtreamDvrContext(
                options.playlist(),
                options.resolve(channel)
            );
            if (!context) {
                return null;
            }
            return (
                findProgramDvrMatch(
                    options.recordings,
                    program,
                    context,
                    options.offsetMinutes(),
                    channel.name
                )?.recordingId ?? null
            );
        },
    };
}

export function injectXtreamGuideDvr(
    playlist: () => XtreamPlaylistData | null | undefined,
    resolve: (channel: EpgGuideChannel) => XtreamLiveChannelItem | undefined
): EpgGuideDvr {
    const recordings = inject(RecordingsService);
    const notifications = inject(NotificationService);
    const settings = inject(SettingsStore);
    return createXtreamGuideDvr({
        playlist,
        resolve,
        recordings,
        notifications,
        directory: () => settings.recordingFolder?.() ?? '',
        offsetMinutes: () => settings.resolvedEpgOffsetMinutes(),
        streamFormat: () => settings.streamFormat?.(),
    });
}
