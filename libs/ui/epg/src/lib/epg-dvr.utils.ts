import type {
    RecordingItem,
    RecordingsService,
} from '@iptvnator/services';
import type {
    EpgProgram,
    RecordingProgramSnapshot,
} from '@iptvnator/shared/interfaces';
import { getProgramTimeMs } from './epg-program.utils';

export interface EpgDvrContext {
    playlistId?: string | null;
    epgChannelId?: string | null;
    sourceItemKey?: string | null;
    channelName?: string | null;
}

export interface DvrScheduleBoundaries {
    readonly startMs: number;
    readonly stopMs: number;
    readonly scheduledStart: string;
    readonly scheduledStop: string;
}

export interface DvrProgramMatchResult {
    readonly recordingId: number;
    readonly isRecording: boolean;
}

const SCHEDULE_START_TOLERANCE_MS = 60_000;

function normalizeMatchKey(value: string | null | undefined): string {
    return value?.trim().toLowerCase() ?? '';
}

function isWithinTolerance(leftMs: number, rightMs: number): boolean {
    return (
        Number.isFinite(leftMs) &&
        Number.isFinite(rightMs) &&
        Math.abs(leftMs - rightMs) <= SCHEDULE_START_TOLERANCE_MS
    );
}

/**
 * Convert EPG programme boundaries into UTC ISO-8601 instants aligned with
 * `Date.now()` in Electron main, applying the user's EPG display offset.
 */
export function getDvrScheduleBoundaries(
    program: Pick<EpgProgram, 'start' | 'stop' | 'startTimestamp' | 'stopTimestamp'>,
    offsetMinutes = 0
): DvrScheduleBoundaries | null {
    const startMs = getProgramTimeMs(program.start, program.startTimestamp, offsetMinutes);
    const stopMs = getProgramTimeMs(program.stop, program.stopTimestamp, offsetMinutes);
    if (!Number.isFinite(startMs) || !Number.isFinite(stopMs) || stopMs <= startMs) {
        return null;
    }
    return {
        startMs,
        stopMs,
        scheduledStart: new Date(startMs).toISOString(),
        scheduledStop: new Date(stopMs).toISOString(),
    };
}

export function buildDvrProgramSnapshot(
    program: Pick<EpgProgram, 'title' | 'desc' | 'start' | 'stop'>
): RecordingProgramSnapshot {
    return {
        title: program.title,
        ...(program.desc ? { description: program.desc } : {}),
        start: program.start,
        stop: program.stop,
    };
}

function matchesRecordingChannel(
    item: RecordingItem,
    context: EpgDvrContext | null | undefined,
    programChannel?: string | null,
    channelNameFallback?: string | null
): boolean {
    const criteriaSourceKey = context?.sourceItemKey?.trim() ?? '';
    const itemSourceKey = item.sourceItemKey?.trim() ?? '';
    const criteriaPlaylistId = context?.playlistId?.trim() ?? '';
    const itemPlaylistId = item.playlistId?.trim() ?? '';
    const playlistMismatch =
        Boolean(criteriaPlaylistId || itemPlaylistId) &&
        criteriaPlaylistId !== itemPlaylistId;

    if (criteriaSourceKey && itemSourceKey) {
        return (
            (!criteriaPlaylistId || !itemPlaylistId || !playlistMismatch) &&
            criteriaSourceKey === itemSourceKey
        );
    }
    if (playlistMismatch) {
        return false;
    }

    const criteriaEpgId = normalizeMatchKey(
        context?.epgChannelId?.trim() || programChannel
    );
    const itemEpgId = normalizeMatchKey(item.epgChannelId);
    if (criteriaEpgId && itemEpgId) {
        return criteriaEpgId === itemEpgId;
    }

    const criteriaName = normalizeMatchKey(
        context?.channelName?.trim() || channelNameFallback
    );
    const itemName = normalizeMatchKey(item.channelName);
    return Boolean(criteriaName && itemName && criteriaName === itemName);
}

function matchesRecordingTime(
    item: RecordingItem,
    program: Pick<EpgProgram, 'start' | 'startTimestamp'>,
    offsetMinutes: number
): boolean {
    const startMs = getProgramTimeMs(program.start, program.startTimestamp, offsetMinutes);
    const hasStartMs = Number.isFinite(startMs);
    const itemScheduledMs = item.scheduledStart ? Date.parse(item.scheduledStart) : Number.NaN;
    if (hasStartMs && Number.isFinite(itemScheduledMs) && isWithinTolerance(itemScheduledMs, startMs)) {
        return true;
    }

    const rawProgramStart = program.start?.trim();
    const itemProgramStart = item.programStart?.trim();
    if (rawProgramStart && itemProgramStart) {
        if (
            rawProgramStart === itemProgramStart ||
            isWithinTolerance(Date.parse(rawProgramStart), Date.parse(itemProgramStart))
        ) {
            return true;
        }
    }

    return (
        hasStartMs &&
        !Number.isFinite(itemScheduledMs) &&
        Boolean(itemProgramStart) &&
        isWithinTolerance(Date.parse(itemProgramStart ?? ''), startMs)
    );
}

function isSchedulableDvrRow(item: RecordingItem): boolean {
    return (
        item.status === 'scheduled' ||
        (item.status === 'recording' &&
            (item.recorderKind === 'dvr-scheduled' || Boolean(item.scheduledStart)))
    );
}

export function findMatchingDvrRecording(
    recordings: readonly RecordingItem[],
    program: Pick<EpgProgram, 'start' | 'startTimestamp' | 'channel'>,
    context?: EpgDvrContext | null,
    offsetMinutes = 0,
    channelNameFallback?: string | null
): RecordingItem | undefined {
    const candidates = recordings.filter(
        (item) =>
            isSchedulableDvrRow(item) &&
            matchesRecordingChannel(item, context, program.channel, channelNameFallback) &&
            matchesRecordingTime(item, program, offsetMinutes)
    );
    return candidates.find((item) => item.status === 'scheduled') ?? candidates[0];
}

export function findMatchingDvrRecordingId(
    recordings: readonly RecordingItem[],
    program: Pick<EpgProgram, 'start' | 'startTimestamp' | 'channel'>,
    context?: EpgDvrContext | null,
    offsetMinutes = 0,
    channelNameFallback?: string | null
): number | null {
    return (
        findMatchingDvrRecording(
            recordings,
            program,
            context,
            offsetMinutes,
            channelNameFallback
        )?.id ?? null
    );
}

export function findProgramDvrMatch(
    recordingsService: Partial<RecordingsService> | null | undefined,
    program: Pick<EpgProgram, 'start' | 'startTimestamp' | 'channel'>,
    context?: EpgDvrContext | null,
    offsetMinutes = 0,
    channelNameFallback?: string | null
): DvrProgramMatchResult | null {
    if (!recordingsService) {
        return null;
    }
    const scheduledStartMs = getProgramTimeMs(
        program.start,
        program.startTimestamp,
        offsetMinutes
    );
    const criteriaChannelName =
        context?.channelName?.trim() || channelNameFallback || null;
    const criteriaEpgChannelId =
        context?.epgChannelId?.trim() || program.channel?.trim() || null;

    if (typeof recordingsService.findScheduledRecordingId === 'function') {
        const recordingId = recordingsService.findScheduledRecordingId({
            playlistId: context?.playlistId,
            epgChannelId: criteriaEpgChannelId,
            sourceItemKey: context?.sourceItemKey,
            channelName: criteriaChannelName,
            scheduledStartMs: Number.isFinite(scheduledStartMs)
                ? scheduledStartMs
                : undefined,
            programStart: program.start,
        });
        if (recordingId == null) {
            return null;
        }
        const activeRows = recordingsService.activeRecordings?.() ?? [];
        return {
            recordingId,
            isRecording: activeRows.some((item) => item.id === recordingId),
        };
    }

    const rows =
        recordingsService.recordings?.() ?? [
            ...(recordingsService.scheduledRecordings?.() ?? []),
            ...(recordingsService.activeRecordings?.() ?? []),
        ];
    const matched = findMatchingDvrRecording(
        rows,
        program,
        context,
        offsetMinutes,
        channelNameFallback
    );
    return matched
        ? { recordingId: matched.id, isRecording: matched.status === 'recording' }
        : null;
}

export function collectDvrScheduledKeys<
    T extends {
        readonly key: string;
        readonly when: 'past' | 'now' | 'future';
        readonly program: EpgProgram;
    },
>(
    entries: readonly T[],
    dvrAvailable: boolean,
    recordingsService: Partial<RecordingsService> | null | undefined,
    context: EpgDvrContext | null | undefined,
    offsetMinutes: number,
    channelNameFallback?: string | null
): Set<string> {
    const keys = new Set<string>();
    if (!dvrAvailable || !recordingsService) {
        return keys;
    }
    for (const entry of entries) {
        if (entry.when === 'past') {
            continue;
        }
        if (
            findProgramDvrMatch(
                recordingsService,
                entry.program,
                context,
                offsetMinutes,
                channelNameFallback
            ) !== null
        ) {
            keys.add(entry.key);
        }
    }
    return keys;
}
