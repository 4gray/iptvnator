import {
    Channel,
    EpgProgram,
    PlaylistMeta,
    playlistDisplayLabel,
    RecordingStartMetadata,
    STORED_HEADER_ALLOWLIST,
    type DvrScheduleRecordingPayload,
} from '@iptvnator/shared/interfaces';
import { isLikelyM3uMovie } from '@iptvnator/shared/m3u-utils';
import {
    resolveChannelEpgLookupKey,
    resolveExternalPlayerHttpHeaders,
} from '@iptvnator/m3u-state';
import type { RecordingsService } from '@iptvnator/services';
import type { NotificationService } from '@iptvnator/services/notifications';
import {
    buildDvrProgramSnapshot,
    findProgramDvrMatch,
    getDvrScheduleBoundaries,
    type EpgDvrContext,
    type EpgGuideChannel,
    type EpgGuideDvr,
    type EpgProgramActivationEvent,
} from '@iptvnator/ui/epg';

export interface M3uDvrScheduleInput {
    readonly channel: Channel;
    readonly program: EpgProgram;
    readonly playlistId: string | null | undefined;
    readonly playlistMeta?: PlaylistMeta | null;
    readonly channelLogoUrl?: string | null;
    readonly offsetMinutes: number;
    readonly directory?: string | null;
}

interface M3uDvrSettingsStore {
    readonly getRecordingFolder?: () => string | undefined;
    readonly recordingFolder?: () => string | undefined;
    readonly resolvedEpgOffsetMinutes?: () => number;
}

export interface M3uDvrActionsDeps {
    readonly recordingsService: {
        readonly supportsDvr: () => boolean;
        readonly scheduleDvrRecording: RecordingsService['scheduleDvrRecording'];
        readonly stopRecording: RecordingsService['stopRecording'];
    };
    readonly notifications: Pick<
        NotificationService,
        'success' | 'info' | 'error'
    >;
    readonly settingsStore?: M3uDvrSettingsStore;
}

export interface CreateM3uGuideDvrOptions {
    readonly resolveChannel: (
        guideChannel: EpgGuideChannel
    ) => Channel | undefined;
    readonly getPlaylistId: () => string | null | undefined;
    readonly getPlaylistMeta: () => PlaylistMeta | null | undefined;
    readonly getOffsetMinutes: () => number;
    readonly getRecordingFolder?: () => string | null | undefined;
    readonly recordingsService: Partial<RecordingsService> | null | undefined;
    readonly notifications: Pick<
        NotificationService,
        'success' | 'info' | 'error'
    >;
}

export function canScheduleM3uChannelDvr(
    channel: Channel | null | undefined
): channel is Channel {
    return Boolean(
        channel?.url?.trim() &&
            channel.radio !== 'true' &&
            !isLikelyM3uMovie(channel)
    );
}

export function isM3uDvrActivationType(
    type: EpgProgramActivationEvent['type']
): type is 'schedule-dvr' | 'cancel-dvr' {
    return type === 'schedule-dvr' || type === 'cancel-dvr';
}

export function buildM3uEpgDvrContext(
    channel: Channel | null | undefined,
    playlistId: string | null | undefined
): EpgDvrContext | null {
    if (!channel) {
        return null;
    }
    return {
        playlistId: playlistId?.trim() || null,
        epgChannelId: resolveChannelEpgLookupKey(channel) || null,
        sourceItemKey: channel.id || null,
        channelName:
            channel.name?.trim() || channel.tvg?.name?.trim() || 'Live TV',
    };
}

function buildM3uAllowlistedHeaders(
    channel: Channel,
    playlistMeta: PlaylistMeta | null | undefined
): {
    headers?: Record<string, string>;
    userAgent?: string;
    referer?: string;
    origin?: string;
} {
    const effective = resolveExternalPlayerHttpHeaders(channel, playlistMeta);
    const candidates: Record<string, string | undefined> = {
        'User-Agent': effective['user-agent'],
        Origin: effective.origin,
        Referer: effective.referer,
    };
    const headers: Record<string, string> = {};
    for (const allowedName of STORED_HEADER_ALLOWLIST) {
        const value = candidates[allowedName]?.trim();
        if (value) {
            headers[allowedName] = value;
        }
    }
    return {
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        userAgent: headers['User-Agent'],
        referer: headers['Referer'],
        origin: headers['Origin'],
    };
}

function buildM3uScheduleMetadata(
    input: M3uDvrScheduleInput,
    playlistId: string
): RecordingStartMetadata {
    const channelName =
        input.channel.name?.trim() ||
        input.channel.tvg?.name?.trim() ||
        'Live TV';
    return {
        channelName,
        channelLogoUrl:
            input.channelLogoUrl?.trim() ||
            input.channel.tvg?.logo?.trim() ||
            undefined,
        playlistId: playlistId || undefined,
        playlistName:
            playlistDisplayLabel(input.playlistMeta?.title) || undefined,
        sourceType: 'm3u',
        epgChannelId: resolveChannelEpgLookupKey(input.channel) || undefined,
        sourceItemKey: input.channel.id || undefined,
        currentProgram: buildDvrProgramSnapshot(input.program),
    };
}

export function buildM3uDvrSchedulePayload(
    input: M3uDvrScheduleInput
): DvrScheduleRecordingPayload | null {
    if (!canScheduleM3uChannelDvr(input.channel)) {
        return null;
    }
    const boundaries = getDvrScheduleBoundaries(
        input.program,
        input.offsetMinutes
    );
    if (!boundaries) {
        return null;
    }
    const playlistId =
        input.playlistId?.trim() || input.playlistMeta?._id?.trim() || '';
    const allowlisted = buildM3uAllowlistedHeaders(
        input.channel,
        input.playlistMeta
    );
    const directory = input.directory?.trim() || undefined;
    return {
        scheduledStart: boundaries.scheduledStart,
        scheduledStop: boundaries.scheduledStop,
        ...(directory ? { directory } : {}),
        metadata: buildM3uScheduleMetadata(input, playlistId),
        source: {
            sourceType: 'm3u',
            playlistId,
            ...(input.channel.id ? { channelId: input.channel.id } : {}),
            streamUrl: input.channel.url.trim(),
        },
        ...allowlisted,
    };
}

export async function scheduleM3uDvrRecording(
    input: Omit<M3uDvrScheduleInput, 'offsetMinutes' | 'directory'> & {
        offsetMinutes?: number;
        directory?: string | null;
    },
    deps: M3uDvrActionsDeps
): Promise<boolean> {
    if (!deps.recordingsService.supportsDvr()) {
        deps.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return false;
    }
    const offsetMinutes =
        input.offsetMinutes ??
        deps.settingsStore?.resolvedEpgOffsetMinutes?.() ??
        0;
    const directory =
        input.directory ??
        deps.settingsStore?.getRecordingFolder?.() ??
        deps.settingsStore?.recordingFolder?.();
    const payload = buildM3uDvrSchedulePayload({
        ...input,
        offsetMinutes,
        directory,
    });
    if (!payload) {
        deps.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return false;
    }
    try {
        const result =
            await deps.recordingsService.scheduleDvrRecording(payload);
        if (result.success) {
            deps.notifications.success('EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS');
            return true;
        }
        if (result.reason === 'already-scheduled') {
            deps.notifications.info(
                'EPG.PROGRAM_DIALOG.SCHEDULED_ALREADY_EXISTS'
            );
            return false;
        }
        deps.notifications.error(
            result.errorCode
                ? `RECORDINGS.ERRORS.${result.errorCode}`
                : 'EPG.PROGRAM_DIALOG.SCHEDULE_FAILED'
        );
        return false;
    } catch {
        deps.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
        return false;
    }
}

export async function cancelM3uDvrRecording(
    recordingId: number | undefined,
    deps: Pick<M3uDvrActionsDeps, 'recordingsService' | 'notifications'>
): Promise<boolean> {
    if (recordingId == null) {
        return false;
    }
    try {
        const result = await deps.recordingsService.stopRecording(recordingId);
        if (!result.success) {
            deps.notifications.error(
                'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP'
            );
            return false;
        }
        return true;
    } catch {
        deps.notifications.error(
            'EMBEDDED_MPV.PLAYER.RECORDING_FAILED_TO_STOP'
        );
        return false;
    }
}

export async function handleM3uDvrActivation(
    event: EpgProgramActivationEvent,
    context: {
        readonly channel: Channel | null | undefined;
        readonly playlistId: string | null | undefined;
        readonly playlistMeta?: PlaylistMeta | null;
        readonly channelLogoUrl?: string | null;
        readonly offsetMinutes: number;
        readonly directory?: string | null;
    },
    deps: M3uDvrActionsDeps
): Promise<boolean> {
    if (event.type === 'cancel-dvr') {
        return cancelM3uDvrRecording(event.recordingId, deps);
    }
    if (event.type === 'schedule-dvr') {
        if (!context.channel) {
            deps.notifications.error('EPG.PROGRAM_DIALOG.SCHEDULE_FAILED');
            return false;
        }
        return scheduleM3uDvrRecording(
            {
                channel: context.channel,
                program: event.program,
                playlistId: context.playlistId,
                playlistMeta: context.playlistMeta,
                channelLogoUrl: context.channelLogoUrl,
                offsetMinutes: context.offsetMinutes,
                directory: context.directory,
            },
            deps
        );
    }
    return false;
}

export function createM3uGuideDvr(
    options: CreateM3uGuideDvrOptions
): EpgGuideDvr {
    const resolveDeps = (): M3uDvrActionsDeps | null => {
        const svc = options.recordingsService;
        if (
            !svc ||
            typeof svc.supportsDvr !== 'function' ||
            typeof svc.scheduleDvrRecording !== 'function' ||
            typeof svc.stopRecording !== 'function'
        ) {
            return null;
        }
        return {
            recordingsService: {
                supportsDvr: () => svc.supportsDvr!(),
                scheduleDvrRecording: (payload) =>
                    svc.scheduleDvrRecording!(payload),
                stopRecording: (id) => svc.stopRecording!(id),
            },
            notifications: options.notifications,
        };
    };

    return {
        canSchedule: (guideChannel, program) => {
            if (options.recordingsService?.supportsDvr?.() !== true) {
                return false;
            }
            const channel = options.resolveChannel(guideChannel);
            if (!canScheduleM3uChannelDvr(channel)) {
                return false;
            }
            const boundaries = getDvrScheduleBoundaries(
                program,
                options.getOffsetMinutes()
            );
            return boundaries !== null && boundaries.stopMs > Date.now();
        },
        schedule: (guideChannel, program) => {
            const channel = options.resolveChannel(guideChannel);
            const deps = resolveDeps();
            if (!channel || !deps) {
                options.notifications.error(
                    'EPG.PROGRAM_DIALOG.SCHEDULE_FAILED'
                );
                return;
            }
            return scheduleM3uDvrRecording(
                {
                    channel,
                    program,
                    playlistId: options.getPlaylistId(),
                    playlistMeta: options.getPlaylistMeta(),
                    offsetMinutes: options.getOffsetMinutes(),
                    directory: options.getRecordingFolder?.(),
                },
                deps
            );
        },
        cancel: (recordingId) => {
            const deps = resolveDeps();
            if (!deps) {
                return;
            }
            return cancelM3uDvrRecording(recordingId, deps);
        },
        findRecordingId: (guideChannel, program) => {
            if (options.recordingsService?.supportsDvr?.() !== true) {
                return null;
            }
            const channel = options.resolveChannel(guideChannel);
            if (!channel) {
                return null;
            }
            const context = buildM3uEpgDvrContext(
                channel,
                options.getPlaylistId()
            );
            return (
                findProgramDvrMatch(
                    options.recordingsService,
                    program,
                    context,
                    options.getOffsetMinutes(),
                    channel.name
                )?.recordingId ?? null
            );
        },
    };
}
