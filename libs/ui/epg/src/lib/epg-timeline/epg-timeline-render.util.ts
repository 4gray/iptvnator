import { TIMELINE_MINUTE_MS, TimelineBlock } from './epg-timeline.utils';

// ───────────────────────── short-programme strategy ─────────────────────────
// A proportional ribbon makes a 5-minute programme a 2px sliver. The fixes:
//   A — a minimum block width so every programme stays clickable; the extra
//       width comes from free air or a share of the next block's left edge,
//       never drawn over it (a crowded short block shrinks to a marker);
//   B — content tiers chosen by rendered width (wide → micro);
//   E — grouping runs of ≥4 consecutive short programmes when zoomed out.
// (C — the hover popover — and D — the zoom slider — live in the components.)

/** Smallest rendered block width; a sliver gets bumped up to this. */
export const TIMELINE_MIN_BLOCK_WIDTH_PX = 40;
/** Narrowest a short block gets when the next programme leaves it no room. */
export const TIMELINE_SQUEEZED_BLOCK_WIDTH_PX = 12;
/** Width left to a short block that is already far behind its time. */
export const TIMELINE_SLIVER_BLOCK_WIDTH_PX = 2;
/** Share of the next programme's width a widened short block may take. */
export const TIMELINE_SHORT_BORROW_SHARE = 0.2;
/** Gap subtracted from each block so neighbours don't touch. */
export const TIMELINE_BLOCK_GAP_PX = 4;
/** Zoom (px/min) bounds for the Ctrl/⌘ + wheel fine-tune gesture. */
export const TIMELINE_ZOOM_MIN = 0.8;
export const TIMELINE_ZOOM_MAX = 6;
/**
 * Multiplicative zoom per wheel pixel: one mouse notch (~100px) is about
 * ×1.22, and a trackpad pinch (a few px per event) stays smooth.
 */
export const TIMELINE_WHEEL_ZOOM_RATE = 0.002;

export type TimelineZoomLevel = 'day' | 'hours' | 'detail';

/**
 * The three zoom presets the toolbar button cycles through. `hours` is the
 * default scale; `detail` matches the zoom a group chip expands to, so the
 * cycle keeps reading consistently after an expand.
 */
export const TIMELINE_ZOOM_LEVELS: readonly {
    readonly level: TimelineZoomLevel;
    readonly scale: number;
}[] = [
    { level: 'day', scale: 1 },
    { level: 'hours', scale: 1.75 },
    { level: 'detail', scale: 3.4 },
];
/** Below this zoom, dense runs of short programmes collapse into a group chip. */
export const TIMELINE_GROUP_ZOOM_MAX = 1.3;
/** Zoom applied when a group chip is expanded. */
export const TIMELINE_GROUP_EXPAND_ZOOM = 3.4;
/** A programme is "short" below this duration (minutes). */
export const TIMELINE_SHORT_MAX_MIN = 10;
/** Minimum consecutive shorts before they group. */
export const TIMELINE_GROUP_MIN_RUN = 4;

export type TimelineTier = 'wide' | 'med' | 'narrow' | 'micro';

export interface TimelineRenderBlock {
    readonly kind: 'block';
    readonly key: string;
    readonly block: TimelineBlock;
    readonly leftPx: number;
    readonly widthPx: number;
    readonly tier: TimelineTier;
    /** Live progress 0–100 for the on-now block, else 0. */
    readonly nowFillPercent: number;
    /** Past programme playable from the catch-up archive. */
    readonly canCatchUp: boolean;
}

export interface TimelineRenderGroup {
    readonly kind: 'group';
    readonly key: string;
    readonly leftPx: number;
    readonly widthPx: number;
    readonly count: number;
    readonly startMs: number;
    readonly stopMs: number;
}

export type TimelineRenderItem = TimelineRenderBlock | TimelineRenderGroup;

export interface TimelineRenderOptions {
    readonly minWidthPx?: number;
    readonly gapPx?: number;
    readonly allowGroup?: boolean;
    readonly nowMs?: number;
    readonly archivePlaybackAvailable?: boolean;
    /** Earliest start playable from the archive; -Infinity = whole past. */
    readonly archiveWindowStartMs?: number;
}

/** Content tier for a block of the given rendered width. */
export function tierFor(widthPx: number): TimelineTier {
    if (widthPx >= 132) return 'wide';
    if (widthPx >= 70) return 'med';
    if (widthPx >= 30) return 'narrow';
    return 'micro';
}

/** Which preset band a (possibly wheel-tuned) scale falls into. */
export function timelineZoomLevelForScale(scale: number): TimelineZoomLevel {
    if (scale < TIMELINE_GROUP_ZOOM_MAX) return 'day';
    if (scale < 3) return 'hours';
    return 'detail';
}

/** The preset after the current band, wrapping detail → day. */
export function nextTimelineZoomScale(scale: number): number {
    const current = timelineZoomLevelForScale(scale);
    const index = TIMELINE_ZOOM_LEVELS.findIndex(
        (entry) => entry.level === current
    );
    const next =
        TIMELINE_ZOOM_LEVELS[(index + 1) % TIMELINE_ZOOM_LEVELS.length];
    return next.scale;
}

/** Adaptive tick spacing (minutes) — denser as the user zooms in. */
export function timelineTickStepForScale(scale: number): number {
    if (scale < 2.2) return 120;
    if (scale < 3.5) return 60;
    if (scale < 5) return 30;
    return 15;
}

function nowFillFor(block: TimelineBlock, nowMs: number): number {
    if (block.when !== 'now') {
        return 0;
    }
    const total = block.stopMs - block.startMs;
    if (total <= 0) {
        return 0;
    }
    const pct = ((nowMs - block.startMs) / total) * 100;
    return Math.min(100, Math.max(0, pct));
}

function toRenderBlock(
    block: TimelineBlock,
    next: TimelineBlock | undefined,
    scale: number,
    minWidthPx: number,
    gapPx: number,
    nowMs: number,
    archivePlaybackAvailable: boolean,
    archiveWindowStartMs: number,
    minLeftPx: number
): TimelineRenderBlock {
    // The right edge stays on the programme's end; the left edge gives way to
    // a widened short neighbour.
    const leftPx = Math.max(block.offsetMin * scale, minLeftPx);
    const naturalWidth = (block.offsetMin + block.durationMin) * scale - leftPx;
    // A short block is widened to the minimum into free air, but into the
    // next programme only by a share of that programme's width: cards never
    // overlap, and a run of shorts cannot carry what follows off its time.
    const roomPx = next
        ? next.offsetMin * scale +
          Math.min(
              minWidthPx,
              next.durationMin * scale * TIMELINE_SHORT_BORROW_SHARE
          ) -
          leftPx
        : Number.POSITIVE_INFINITY;
    // The marker floor is what moves later blocks off their time. Once a
    // block is itself a minimum width late, it gives the floor up for a
    // sliver, so a long run of shorts stops adding to the delay.
    const latePx = leftPx - block.offsetMin * scale;
    const floorPx =
        latePx > minWidthPx
            ? TIMELINE_SLIVER_BLOCK_WIDTH_PX
            : TIMELINE_SQUEEZED_BLOCK_WIDTH_PX;
    const rawWidth = Math.max(
        Math.min(minWidthPx, floorPx + gapPx),
        Math.min(
            Math.max(minWidthPx, naturalWidth),
            Math.max(naturalWidth, roomPx)
        )
    );
    return {
        kind: 'block',
        key: block.key,
        block,
        leftPx,
        widthPx: rawWidth - gapPx,
        tier: tierFor(rawWidth),
        nowFillPercent: nowFillFor(block, nowMs),
        canCatchUp:
            archivePlaybackAvailable &&
            (block.when === 'past' || block.when === 'now') &&
            block.startMs >= archiveWindowStartMs,
    };
}

/**
 * Turn timeline blocks into positioned render items, applying the minimum-width
 * floor (A), per-width content tiers (B) and short-run grouping (E).
 */
export function buildTimelineRenderItems(
    blocks: readonly TimelineBlock[],
    scale: number,
    options: TimelineRenderOptions = {}
): TimelineRenderItem[] {
    const minWidthPx = options.minWidthPx ?? TIMELINE_MIN_BLOCK_WIDTH_PX;
    const gapPx = options.gapPx ?? TIMELINE_BLOCK_GAP_PX;
    const allowGroup = options.allowGroup ?? false;
    const nowMs = options.nowMs ?? Date.now();
    const archiveAvailable = options.archivePlaybackAvailable ?? false;
    const archiveWindowStartMs =
        options.archiveWindowStartMs ?? Number.NEGATIVE_INFINITY;

    const items: TimelineRenderItem[] = [];
    const nextBlockOf = new Map<TimelineBlock, TimelineBlock>();
    blocks.forEach((block, index) => {
        const next = blocks[index + 1];
        if (next) nextBlockOf.set(block, next);
    });
    let run: TimelineBlock[] = [];
    // Where the next item may start: the previous item's right edge plus the
    // gap. A short programme widened to the minimum pushes its neighbour's
    // left edge instead of being drawn over it.
    let minLeftPx = Number.NEGATIVE_INFINITY;

    const pushItem = (item: TimelineRenderItem) => {
        items.push(item);
        minLeftPx = item.leftPx + item.widthPx + gapPx;
    };

    const pushBlock = (block: TimelineBlock) =>
        pushItem(
            toRenderBlock(
                block,
                nextBlockOf.get(block),
                scale,
                minWidthPx,
                gapPx,
                nowMs,
                archiveAvailable,
                archiveWindowStartMs,
                minLeftPx
            )
        );

    const flushRun = () => {
        if (run.length >= TIMELINE_GROUP_MIN_RUN) {
            const first = run[0];
            const last = run[run.length - 1];
            const leftPx = Math.max(first.offsetMin * scale, minLeftPx);
            const endPx =
                first.offsetMin * scale +
                ((last.stopMs - first.startMs) / TIMELINE_MINUTE_MS) * scale;
            pushItem({
                kind: 'group',
                key: `group-${first.key}-${last.key}`,
                leftPx,
                widthPx: Math.max(minWidthPx, endPx - leftPx) - gapPx,
                count: run.length,
                startMs: first.startMs,
                stopMs: last.stopMs,
            });
        } else {
            run.forEach(pushBlock);
        }
        run = [];
    };

    for (const block of blocks) {
        // Never fold the on-air programme into a "N short" group chip — that
        // drops its `when: 'now'` highlight and leaves the auto-focused viewport
        // centred on a chip with no visible "now" state. Keep it standalone.
        if (
            allowGroup &&
            block.durationMin < TIMELINE_SHORT_MAX_MIN &&
            block.when !== 'now'
        ) {
            run.push(block);
            continue;
        }
        flushRun();
        pushBlock(block);
    }
    flushRun();

    return items;
}
