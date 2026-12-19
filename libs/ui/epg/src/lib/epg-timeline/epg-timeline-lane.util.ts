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
 * `TIMELINE_LANE_OVERRUN_TOLERANCE_MS`) is not a conflict: the earlier
 * programme is shortened to the next one's start instead of being dropped.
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
 * Index of the last entry (in stop order, before `index`) that can precede
 * `entries[index]`: it started earlier and overruns it by no more than the
 * tolerance. -1 when there is none.
 */
function findPredecessor(
    entries: readonly TimelineLaneEntry[],
    index: number
): number {
    const entry = entries[index];
    const latestStopMs = entry.startMs + TIMELINE_LANE_OVERRUN_TOLERANCE_MS;
    let low = 0;
    let high = index - 1;
    let candidate = -1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (entries[middle].stopMs <= latestStopMs) {
            candidate = middle;
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    // A programme shorter than the tolerance can end in time yet start no
    // earlier than this one; it cannot come before it.
    while (candidate >= 0 && entries[candidate].startMs >= entry.startMs) {
        candidate--;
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

    // Weighted interval scheduling over entries in stop order.
    const byStop = dropSameSlotDuplicates(entries).sort(
        (left, right) =>
            left.stopMs - right.stopMs || left.startMs - right.startMs
    );
    const count = byStop.length;
    const best = new Array<number>(count).fill(0);
    const predecessor = new Array<number>(count).fill(-1);
    const taken = new Array<boolean>(count).fill(false);

    for (let index = 0; index < count; index++) {
        const entry = byStop[index];
        const before = findPredecessor(byStop, index);
        const previous = before >= 0 ? byStop[before] : null;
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
        } else {
            best[index] = withoutEntry;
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
