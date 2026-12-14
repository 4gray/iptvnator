import { getProgramTimeMs } from '../epg-program.utils';
import { EMPTY, finalize } from 'rxjs';
import {
    EpgItemDialogAction,
    EpgItemDialogData,
} from '../epg-item-description/epg-item-description.component';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { TimelineRenderBlock } from '../epg-timeline/epg-timeline-render.util';
import {
    EpgGuideCatchUp,
    EpgGuideChannel,
    EpgGuideDvr,
    EpgGuideSearchHit,
} from './epg-guide-source';

export interface EpgGuideDialogHost {
    /** The rows currently rendered, in display order. */
    rows(): readonly EpgGuideChannel[];
    /** EPG display offset in minutes; search hits carry provider instants. */
    offsetMinutes(): number;
    /** Move the keyboard focus to a row and scroll it into view. */
    focusRow(rowIndex: number): void;
    /** Switch playback to the channel (a no-op when it already plays). */
    activate(channel: EpgGuideChannel): void;
    catchUp(): EpgGuideCatchUp | undefined;
    dvr?(): EpgGuideDvr | undefined;
    isChannelVisible?(epgKey: string): boolean;
}

/**
 * Every programme-dialog entry point of the guide: a card's details, a
 * catch-up request and a search hit. Split out of the shell component, which
 * owns rows, focus and playback and supplies them through the host.
 */
export class EpgGuideDialogController {
    private details?: { epgKey: string | null; owner: AbortController };
    constructor(
        private readonly programmeDialog: EpgProgrammeDialogService,
        private readonly host: EpgGuideDialogHost
    ) {}

    openDetails(
        channel: EpgGuideChannel | undefined,
        item: TimelineRenderBlock | undefined
    ): void {
        if (!channel || !item) {
            return;
        }
        const when = item.block.when;
        const dvr = this.host.dvr?.();
        const dvrScheduleAvailable =
            Boolean(dvr?.canSchedule(channel, item.block.program)) &&
            (when === 'now' || when === 'future');
        const dvrScheduledRecordingId = dvrScheduleAvailable
            ? (dvr?.findRecordingId(channel, item.block.program) ?? null)
            : null;
        this.openForChannel(channel.epgKey, {
            ...item.block.program,
            channelName: channel.name,
            channelLogo: channel.logoUrl,
            primaryAction:
                when === 'now' ? 'live' : item.canCatchUp ? 'timeshift' : null,
            archiveUnavailableNote: when === 'past' && !item.canCatchUp,
            ...(dvrScheduleAvailable
                ? {
                      dvrScheduleAvailable: true,
                      dvrScheduledRecordingId,
                  }
                : {}),
        }).subscribe((result: EpgItemDialogAction | undefined) => {
            if (result === 'live') {
                this.host.activate(channel);
            } else if (result === 'timeshift') {
                this.watch(channel, item);
            } else if (result === 'schedule-dvr' && dvrScheduleAvailable) {
                void dvr?.schedule(channel, item.block.program);
            } else if (
                result === 'cancel-dvr' &&
                dvrScheduleAvailable &&
                dvrScheduledRecordingId != null
            ) {
                void dvr?.cancel(dvrScheduledRecordingId);
            }
        });
    }

    watch(channel: EpgGuideChannel, item: TimelineRenderBlock): void {
        this.host
            .catchUp()
            ?.watch(channel, item.block.program, this.host.rows());
    }

    /**
     * Open a search hit. When the host resolved the hit's row, focus and reveal
     * it and label the dialog with that channel; an unresolved hit still opens,
     * just without a channel.
     */
    openSearchResult(hit: EpgGuideSearchHit): void {
        const rows = this.host.rows();
        const rowIndex =
            hit.channelId === null
                ? -1
                : rows.findIndex(
                      (row) =>
                          row.id === hit.channelId &&
                          (hit.channelEpgKey === undefined ||
                              row.epgKey === hit.channelEpgKey)
                  );
        const channel = rowIndex < 0 ? null : rows[rowIndex];
        if (channel) {
            this.host.focusRow(rowIndex);
        }
        const dvr = channel ? this.host.dvr?.() : undefined;
        const stopMs = getProgramTimeMs(
            hit.program.stop,
            hit.program.stopTimestamp,
            this.host.offsetMinutes()
        );
        const dvrScheduleAvailable =
            Boolean(channel && dvr?.canSchedule(channel, hit.program)) &&
            Number.isFinite(stopMs) &&
            stopMs > Date.now();
        const dvrScheduledRecordingId =
            channel && dvrScheduleAvailable
                ? (dvr?.findRecordingId(channel, hit.program) ?? null)
                : null;
        this.openForChannel(
            hit.channelEpgKey ?? channel?.epgKey,
            channel
                ? {
                      ...hit.program,
                      channelName: channel.name,
                      channelLogo: channel.logoUrl,
                      ...(dvrScheduleAvailable
                          ? {
                                dvrScheduleAvailable: true,
                                dvrScheduledRecordingId,
                            }
                          : {}),
                  }
                : {
                      ...hit.program,
                      channelName: hit.channelName ?? null,
                  }
        ).subscribe((result: EpgItemDialogAction | undefined) => {
            if (!channel || !dvrScheduleAvailable) {
                return;
            }
            if (result === 'schedule-dvr') {
                void dvr?.schedule(channel, hit.program);
            } else if (
                result === 'cancel-dvr' &&
                dvrScheduledRecordingId != null
            ) {
                void dvr?.cancel(dvrScheduledRecordingId);
            }
        });
    }

    checkVisibility(): void {
        if (
            this.details?.epgKey &&
            this.host.isChannelVisible?.(this.details.epgKey) === false
        )
            this.close();
    }

    close(): void {
        this.details?.owner.abort();
        this.details = undefined;
    }

    private openForChannel(
        epgKey: string | null | undefined,
        data: EpgItemDialogData
    ) {
        if (epgKey && this.host.isChannelVisible?.(epgKey) === false)
            return EMPTY;
        this.close();
        const details = {
            epgKey: epgKey ?? null,
            owner: new AbortController(),
        };
        this.details = details;
        return this.programmeDialog.open(data, details.owner.signal).pipe(
            finalize(() => {
                if (this.details === details) this.details = undefined;
            })
        );
    }

    /**
     * A hit's start as the guide displays it. Results come straight from the
     * host's EPG store, so they carry provider instants and must go through
     * the same display-offset shift as every other time in the guide.
     */
    searchHitStartMs(hit: EpgGuideSearchHit): number {
        return getProgramTimeMs(
            hit.program.start,
            hit.program.startTimestamp,
            this.host.offsetMinutes()
        );
    }
}
