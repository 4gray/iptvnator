import { computed, type DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { RecordingsService } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgDvrContext, findProgramDvrMatch } from '../epg-dvr.utils';
import type { EpgItemDialogAction } from '../epg-item-description/epg-item-description.component';
import {
    EpgProgramActivationEvent,
    isAllowedArchiveAction,
} from '../epg-program-activation-event';
import type { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { epgDialogActionFor } from './epg-archive.util';
import {
    type EpgTimelineSummary,
    summaryHasTimeRange,
    summaryHasTitle,
    summaryMinutesLeft,
    summaryProgress,
    summaryTimeMs,
} from './epg-summary.util';
import type { EpgTimelineEmptyReason } from './epg-timeline-empty-state.component';
import { hasProgramsForDateKey, TimelineWhen } from './epg-timeline.utils';

export function createEpgSummaryViewState(
    summary: () => EpgTimelineSummary | null,
    nowMs: () => number,
    offsetMinutes: () => number
) {
    return {
        hasSummary: computed(() => summaryHasTitle(summary())),
        hasTimeRange: computed(() => summaryHasTimeRange(summary())),
        progress: computed(() =>
            summaryProgress(summary(), nowMs(), offsetMinutes())
        ),
        minutesLeft: computed(() =>
            summaryMinutesLeft(summary(), nowMs(), offsetMinutes())
        ),
        startMs: computed(() =>
            summaryTimeMs(summary()?.start, offsetMinutes())
        ),
        stopMs: computed(() => summaryTimeMs(summary()?.stop, offsetMinutes())),
    };
}

export type EpgViewRenderState<TReady extends string> =
    | 'loading'
    | TReady
    | EpgTimelineEmptyReason;

export function resolveEpgViewRenderState<TReady extends string>(
    readyState: TReady,
    loading: boolean,
    emptyReason: EpgTimelineEmptyReason,
    programs: readonly EpgProgram[],
    viewDayKey: string,
    offsetMinutes: number
): EpgViewRenderState<TReady> {
    if (loading) {
        return 'loading';
    }
    if (emptyReason !== 'none') {
        return emptyReason;
    }
    if (programs.length === 0) {
        return 'channel-unmapped';
    }
    if (!hasProgramsForDateKey(programs, viewDayKey, offsetMinutes)) {
        return 'empty-day';
    }
    return readyState;
}

export interface OpenEpgProgrammeDetailsOptions {
    readonly destroyRef: DestroyRef;
    readonly programmeDialog: EpgProgrammeDialogService;
    readonly recordingsService: Partial<RecordingsService> | null | undefined;
    readonly program: EpgProgram;
    readonly when: TimelineWhen;
    readonly canCatchUp: boolean;
    readonly channelName: string;
    readonly channelLogo: string;
    readonly offsetMinutes: number;
    readonly archivePlaybackAvailable: boolean;
    readonly archiveDownloadAvailable: boolean;
    readonly archiveContextKey: () => string | null;
    readonly dvrAvailable: boolean;
    readonly dvrContext: EpgDvrContext | null | undefined;
    readonly onSelect?: () => void;
    readonly onReturnToLive: () => void;
    readonly onProgramActivated: (event: EpgProgramActivationEvent) => void;
}

export function openEpgProgrammeDetails(
    options: OpenEpgProgrammeDetailsOptions
): void {
    const capturedContextKey = options.archiveContextKey();
    const dvrScheduleAvailable =
        options.dvrAvailable &&
        (options.when === 'now' || options.when === 'future');
    const dvrMatch = dvrScheduleAvailable
        ? findProgramDvrMatch(
              options.recordingsService,
              options.program,
              options.dvrContext,
              options.offsetMinutes,
              options.channelName
          )
        : null;

    options.programmeDialog
        .open({
            ...options.program,
            channelName: options.channelName,
            channelLogo: options.channelLogo,
            archiveUrlAvailable: options.canCatchUp,
            archiveDownloadAvailable:
                options.archiveDownloadAvailable &&
                options.when === 'past' &&
                options.canCatchUp,
            primaryAction: epgDialogActionFor(options.when, options.canCatchUp),
            archiveUnavailableNote:
                options.when === 'past' && !options.archivePlaybackAvailable,
            ...(dvrScheduleAvailable
                ? {
                      dvrScheduleAvailable: true,
                      dvrScheduledRecordingId: dvrMatch?.recordingId ?? null,
                      ...(dvrMatch !== null
                          ? { dvrIsRecording: dvrMatch.isRecording }
                          : {}),
                  }
                : {}),
        })
        .pipe(takeUntilDestroyed(options.destroyRef))
        .subscribe((result: EpgItemDialogAction | undefined) => {
            if (capturedContextKey !== options.archiveContextKey()) {
                return;
            }
            if (result === 'live') {
                options.onReturnToLive();
            } else if (
                isAllowedArchiveAction(
                    result,
                    options.canCatchUp,
                    options.archiveDownloadAvailable && options.when === 'past'
                )
            ) {
                options.onProgramActivated({
                    program: options.program,
                    type: result,
                });
            } else if (result === 'timeshift') {
                options.onSelect?.();
                options.onProgramActivated({
                    program: options.program,
                    type: 'timeshift',
                });
            } else if (result === 'schedule-dvr' && dvrScheduleAvailable) {
                options.onProgramActivated({
                    program: options.program,
                    type: 'schedule-dvr',
                });
            } else if (
                result === 'cancel-dvr' &&
                dvrScheduleAvailable &&
                dvrMatch !== null
            ) {
                options.onProgramActivated({
                    program: options.program,
                    type: 'cancel-dvr',
                    recordingId: dvrMatch.recordingId,
                });
            }
        });
}
