import { DestroyRef, inject, signal, type Signal } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import {
    PHONE_VIEWPORT_QUERY,
    viewportMediaQuery,
} from '@iptvnator/ui/breakpoints';
import { addDays } from 'date-fns';
export {
    buildGuideTicks,
    guideNowLeftPx,
    guideTrackWidthPx,
    guideXForMs,
} from '@iptvnator/shared/epg';
import { parseEpgDateKey } from '../epg-date';
import {
    buildTimelineBlocks,
    TimelineAxis,
} from '../epg-timeline/epg-timeline.utils';
import {
    buildTimelineRenderItems,
    TimelineRenderBlock,
    tierFor,
} from '../epg-timeline/epg-timeline-render.util';

/** Pixels per hour. */
export const EPG_GUIDE_ZOOM_MIN = 120;
export const EPG_GUIDE_ZOOM_MAX = 480;
export const EPG_GUIDE_ZOOM_STEP = 20;
export const EPG_GUIDE_ZOOM_DEFAULT = 240;

export type EpgGuideDensity = 'comfortable' | 'compact';
export const EPG_GUIDE_ROW_HEIGHT_PX: Record<EpgGuideDensity, number> = {
    comfortable: 60,
    compact: 44,
};
export const EPG_GUIDE_CHANNEL_COLUMN_PX = 232;
/** On a phone the programmes need the width more than the channel names. */
export const EPG_GUIDE_PHONE_CHANNEL_COLUMN_PX = 132;
/**
 * The channel column for the current viewport. It follows the phone query,
 * so a phone rotated while the guide is open gets the matching column.
 * Call in an injection context.
 */
export function epgGuideChannelColumnPx(): Signal<number> {
    const query = viewportMediaQuery(PHONE_VIEWPORT_QUERY);
    const width = () =>
        query?.matches
            ? EPG_GUIDE_PHONE_CHANNEL_COLUMN_PX
            : EPG_GUIDE_CHANNEL_COLUMN_PX;
    const column = signal(width());
    if (query) {
        const onChange = () => column.set(width());
        query.addEventListener('change', onChange);
        inject(DestroyRef).onDestroy(() =>
            query.removeEventListener('change', onChange)
        );
    }
    return column.asReadonly();
}
/** Rows loaded ahead of the rendered range, in each direction. */
export const EPG_GUIDE_ROW_BUFFER = 10;

export function findGuideProgramme(
    blocks: readonly TimelineRenderBlock[],
    programme: TimelineRenderBlock['block'] | undefined
): number {
    return programme
        ? blocks.findIndex(
              ({ block }) =>
                  block.startMs === programme.startMs &&
                  block.stopMs === programme.stopMs &&
                  block.program.title === programme.program.title
          )
        : -1;
}

/**
 * Guide rows are shorter (44–60px) than the timeline ribbon, so the shared
 * `TIMELINE_MIN_BLOCK_WIDTH_PX`/`TIMELINE_BLOCK_GAP_PX` floor (40px/4px) is
 * too generous here — it would make `tierFor`'s micro branch unreachable at
 * common zoom levels. The guide uses its own, tighter floor and gap.
 */
const EPG_GUIDE_MIN_BLOCK_WIDTH_PX = 14;
const EPG_GUIDE_BLOCK_GAP_PX = 3;

/** One selected day in DISPLAY time (local midnight to local midnight). */
export interface EpgGuideDayAxis extends TimelineAxis {
    readonly dayKey: string;
}

export interface EpgGuideRowLayoutOptions {
    readonly axis: EpgGuideDayAxis;
    readonly hourWidthPx: number;
    readonly nowMs: number;
    readonly offsetMinutes: number;
    readonly canWatch?: (program: EpgProgram) => boolean;
    /**
     * Pull a card that began before the axis start in to the lane's left
     * edge, so its title is readable in a lane that does not scroll back.
     */
    readonly clampToStart?: boolean;
}

/**
 * A DST transition day is 23 or 25 hours, not 24 — `addDays` walks the
 * calendar (local midnight to local midnight), so `endMs - startMs` is not a
 * fixed constant. `guideTrackWidthPx` and `buildGuideTicks` below derive their
 * geometry from that span instead of assuming a 24-hour day.
 */
export function buildGuideDayAxis(dayKey: string): EpgGuideDayAxis {
    const start = parseEpgDateKey(dayKey);
    return {
        dayKey,
        startMs: start.getTime(),
        endMs: addDays(start, 1).getTime(),
    };
}

/**
 * Positioned blocks for one channel row, sharing the timeline's block maths
 * (`buildTimelineBlocks` → `buildTimelineRenderItems`) so both guides agree
 * on tiers and the on-now fill, though the guide applies its own tighter
 * minimum width and gap (`EPG_GUIDE_MIN_BLOCK_WIDTH_PX`/
 * `EPG_GUIDE_BLOCK_GAP_PX`) sized for its shorter rows. Programmes are shifted
 * into display time by `offsetMinutes` and compared with the wall-clock
 * `nowMs` (the display form of the EPG offset contract). Short-run grouping
 * is off: a grid row has no room for group chips.
 *
 * A programme that started the previous day and is still airing keeps a
 * negative `leftPx` (it is not re-clamped to the axis start) — the caller's
 * lane must clip with `overflow: hidden` rather than relying on layout to
 * hide the offscreen portion.
 */
export function buildGuideRowBlocks(
    programs: readonly EpgProgram[],
    options: EpgGuideRowLayoutOptions
): TimelineRenderBlock[] {
    const { axis, hourWidthPx, nowMs, offsetMinutes, canWatch } = options;
    const blocks = buildTimelineBlocks(
        programs,
        axis,
        nowMs,
        offsetMinutes
    ).filter(
        (block) => block.stopMs > axis.startMs && block.startMs < axis.endMs
    );
    const items = buildTimelineRenderItems(blocks, hourWidthPx / 60, {
        minWidthPx: EPG_GUIDE_MIN_BLOCK_WIDTH_PX,
        gapPx: EPG_GUIDE_BLOCK_GAP_PX,
        allowGroup: false,
        nowMs,
        archivePlaybackAvailable: canWatch !== undefined,
    });
    return items
        .filter((item): item is TimelineRenderBlock => item.kind === 'block')
        .map((item) =>
            item.canCatchUp && !canWatch?.(item.block.program)
                ? { ...item, canCatchUp: false }
                : item
        )
        .map((item) => {
            if (!options.clampToStart || item.leftPx >= 0) return item;
            const widthPx = Math.max(
                EPG_GUIDE_MIN_BLOCK_WIDTH_PX,
                item.widthPx + item.leftPx
            );
            // The on-now fill is measured over the visible part, so its edge
            // stays on the now line.
            const visibleMs = item.block.stopMs - axis.startMs;
            const nowFillPercent =
                item.block.when === 'now' && visibleMs > 0
                    ? Math.min(
                          100,
                          Math.max(
                              0,
                              ((nowMs - axis.startMs) / visibleMs) * 100
                          )
                      )
                    : item.nowFillPercent;
            return {
                ...item,
                leftPx: 0,
                widthPx,
                tier: tierFor(widthPx),
                nowFillPercent,
            };
        });
}
