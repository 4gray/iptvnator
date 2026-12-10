import {
    epgProviderClockMs,
    foldSearchText,
} from '@iptvnator/shared/interfaces';
import { EpgGuideDayAxis } from '../epg-guide/epg-guide-layout.util';
import { EpgGuideChannel } from '../epg-guide/epg-guide-source';

const MINUTE_MS = 60_000;

/** The lane always spans three hours: half an hour back, 2.5 hours ahead. */
export const PANEL_TIMELINE_SPAN_MS = 3 * 60 * MINUTE_MS;
export const PANEL_TIMELINE_LOOKBACK_MS = 30 * MINUTE_MS;
/** The window moves in 5-minute steps, so programmes reload at most that often. */
export const PANEL_TIMELINE_STEP_MS = 5 * MINUTE_MS;
export const PANEL_TIMELINE_TICK_MS = 30 * MINUTE_MS;
export const PANEL_TIMELINE_CHANNEL_COLUMN_PX = 196;
export const PANEL_TIMELINE_ROW_HEIGHT_PX = 60;

/**
 * The three-hour axis in DISPLAY time for a wall-clock `nowMs`. The start
 * snaps to the 5-minute step, so a clock tick inside one step keeps the same
 * axis (and the same loaded programmes).
 */
export function buildPanelTimelineAxis(nowMs: number): EpgGuideDayAxis {
    const step =
        Math.floor(nowMs / PANEL_TIMELINE_STEP_MS) * PANEL_TIMELINE_STEP_MS;
    const startMs = step - PANEL_TIMELINE_LOOKBACK_MS;
    return {
        dayKey: `panel:${startMs}`,
        startMs,
        endMs: startMs + PANEL_TIMELINE_SPAN_MS,
    };
}

/** The axis as a request window: provider-clock instants (offset removed). */
export function panelTimelineRequestRange(
    axis: EpgGuideDayAxis,
    offsetMinutes: number
): { fromMs: number; toMs: number } {
    return {
        fromMs: epgProviderClockMs(axis.startMs, offsetMinutes),
        toMs: epgProviderClockMs(axis.endMs, offsetMinutes),
    };
}

export interface PanelTimelineTick {
    readonly ms: number;
    readonly leftPx: number;
}

/** Half-hour labels inside the axis, positioned on the lane. */
export function buildPanelTimelineTicks(
    axis: EpgGuideDayAxis,
    hourWidthPx: number
): PanelTimelineTick[] {
    const ticks: PanelTimelineTick[] = [];
    const first =
        Math.ceil(axis.startMs / PANEL_TIMELINE_TICK_MS) *
        PANEL_TIMELINE_TICK_MS;
    for (let ms = first; ms < axis.endMs; ms += PANEL_TIMELINE_TICK_MS) {
        ticks.push({
            ms,
            leftPx: panelTimelineOffsetPx(axis, ms, hourWidthPx),
        });
    }
    return ticks;
}

export function panelTimelineOffsetPx(
    axis: EpgGuideDayAxis,
    ms: number,
    hourWidthPx: number
): number {
    return ((ms - axis.startMs) / (60 * MINUTE_MS)) * hourWidthPx;
}

/** Hour width that fits the whole span into the lane. */
export function panelTimelineHourWidth(laneWidthPx: number): number {
    const hours = PANEL_TIMELINE_SPAN_MS / (60 * MINUTE_MS);
    return Math.max(60, laneWidthPx / hours);
}

/** Channel name filter folded like the guide's search (`foldSearchText`). */
export function filterPanelTimelineChannels(
    channels: readonly EpgGuideChannel[],
    term: string
): readonly EpgGuideChannel[] {
    const query = foldSearchText(term.trim());
    if (!query) return channels;
    return channels.filter((channel) =>
        foldSearchText(channel.name).includes(query)
    );
}

/**
 * Reports the width left for the programme lanes whenever `host` resizes.
 * Without `ResizeObserver` (jsdom) the lanes keep their minimum hour width.
 */
export function observePanelTimelineLaneWidth(
    host: HTMLElement,
    channelColumnPx: number,
    onWidth: (width: number) => void
): () => void {
    if (typeof ResizeObserver === 'undefined') return () => undefined;
    const observer = new ResizeObserver(([entry]) =>
        onWidth(Math.max(0, entry.contentRect.width - channelColumnPx))
    );
    observer.observe(host);
    return () => observer.disconnect();
}
