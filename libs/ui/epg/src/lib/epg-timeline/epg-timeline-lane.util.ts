import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { getProgramMetadataScore } from '../epg-program.utils';

/**
 * A ribbon is one lane of time: two programmes can never be on air at once.
 * Providers break that in two ways, and both used to draw cards on top of
 * each other at every zoom:
 *
 *   - a second schedule for the same channel (a regional variant, or the same
 *     feed shifted by a few minutes), merged into one listing;
 *   - a programme that runs a few minutes into the next one.
 *
 * `resolveTimelineLane` keeps one consistent schedule: the non-overlapping
 * set that covers the most air time, preferring programmes that follow each
 * other without a gap and carry more metadata. A small overrun (up to
 * `TIMELINE_LANE_OVERRUN_TOLERANCE_MS`, and never more than half of the
 * programme) is not a conflict: the earlier programme is shortened to the
 * next one's start instead of being dropped.
 */
export const TIMELINE_LANE_OVERRUN_TOLERANCE_MS = 5 * 60_000;

/** Weight of one minute on air; every tie-breaker stays below it. */
const MINUTE_MS = 60_000;
/** Bonus for starting exactly where the previous programme ends. */
const CONTIGUOUS_BONUS_MS = MINUTE_MS / 2;
/** Bonus per metadata point (description, category, …), capped well below a minute. */
const METADATA_BONUS_MS = 1_000;

export interface TimelineLaneEntry {
    readonly program: EpgProgram;
    readonly startMs: number;
    readonly stopMs: number;
}

function hasOverlap(entries: readonly TimelineLaneEntry[]): boolean {
    let latestStopMs = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
        if (entry.startMs < latestStopMs) {
            return true;
        }
        latestStopMs = Math.max(latestStopMs, entry.stopMs);
    }
    return false;
}

/** One entry per exact time slot: the one with the most metadata. */
function dropSameSlotDuplicates<T extends TimelineLaneEntry>(
    entries: readonly T[]
): T[] {
    const bySlot = new Map<string, T>();
    for (const entry of entries) {
        const slot = `${entry.startMs}|${entry.stopMs}`;
        const existing = bySlot.get(slot);
        if (
            !existing ||
            getProgramMetadataScore(entry.program) >
                getProgramMetadataScore(existing.program)
        ) {
            bySlot.set(slot, entry);
        }
    }
    return Array.from(bySlot.values());
}

/**
 * When an entry counts as over for the programme after it: its stop less the
 * tolerated overrun, which never takes more than half of the programme. It is
 * always after the entry's own start, so whatever follows starts later and
 * shortening the entry to that start leaves it a real duration.
 */
function laneStopMs(entry: TimelineLaneEntry): number {
    const durationMs = entry.stopMs - entry.startMs;
    return (
        entry.stopMs -
        Math.min(TIMELINE_LANE_OVERRUN_TOLERANCE_MS, durationMs / 2)
    );
}

/**
 * Index of the last entry (in lane-stop order, before `index`) that is over
 * when `entries[index]` starts; every entry before it is over as well. -1
 * when there is none.
 */
function findPredecessor(
    laneStops: readonly number[],
    index: number,
    startMs: number
): number {
    let low = 0;
    let high = index - 1;
    let candidate = -1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (laneStops[middle] <= startMs) {
            candidate = middle;
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    return candidate;
}

/**
 * Reduce start-sorted entries to one lane. Entries that already form a lane
 * are returned as they are (the common case, and a cheap one). The result is
 * start-sorted; a shortened entry is a copy with an earlier `stopMs`.
 */
export function resolveTimelineLane<T extends TimelineLaneEntry>(
    entries: readonly T[]
): T[] {
    if (!hasOverlap(entries)) {
        return entries.slice();
    }

    // Weighted interval scheduling over entries in lane-stop order: every
    // entry up to an entry's predecessor is over before it starts, so any
    // chain chosen among them can come before it.
    const byStop = dropSameSlotDuplicates(entries).sort(
        (left, right) =>
            laneStopMs(left) - laneStopMs(right) || left.startMs - right.startMs
    );
    const laneStops = byStop.map(laneStopMs);
    const count = byStop.length;
    const best = new Array<number>(count).fill(0);
    const predecessor = new Array<number>(count).fill(-1);
    const taken = new Array<boolean>(count).fill(false);
    /** Last entry of the best chain among entries 0..index, or -1. */
    const chainEnd = new Array<number>(count).fill(-1);

    for (let index = 0; index < count; index++) {
        const entry = byStop[index];
        const before = findPredecessor(laneStops, index, entry.startMs);
        const previous =
            before >= 0 && chainEnd[before] >= 0
                ? byStop[chainEnd[before]]
                : null;
        const overrunMs = previous
            ? Math.max(0, previous.stopMs - entry.startMs)
            : 0;
        const weight =
            entry.stopMs -
            entry.startMs -
            overrunMs +
            (previous && previous.stopMs === entry.startMs
                ? CONTIGUOUS_BONUS_MS
                : 0) +
            getProgramMetadataScore(entry.program) * METADATA_BONUS_MS +
            (before >= 0 ? best[before] : 0);
        const withoutEntry = index > 0 ? best[index - 1] : 0;

        if (weight >= withoutEntry) {
            best[index] = weight;
            predecessor[index] = before;
            taken[index] = true;
            chainEnd[index] = index;
        } else {
            best[index] = withoutEntry;
            chainEnd[index] = chainEnd[index - 1];
        }
    }

    const lane: T[] = [];
    for (let index = count - 1; index >= 0;) {
        if (taken[index]) {
            lane.push(byStop[index]);
            index = predecessor[index];
        } else {
            index--;
        }
    }
    lane.reverse();

    return lane.map((entry, index) => {
        const next = lane[index + 1];
        return next && entry.stopMs > next.startMs
            ? { ...entry, stopMs: next.startMs }
            : entry;
    });
}
