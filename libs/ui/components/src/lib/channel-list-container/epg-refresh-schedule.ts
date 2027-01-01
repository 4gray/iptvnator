import { EpgProgram } from '@iptvnator/shared/interfaces';

/** Refetch no sooner than this after a boundary, so a burst never loops. */
export const EPG_REFRESH_MIN_DELAY_MS = 15_000;
/** Refetch at least this often, for lists whose programmes are all long. */
export const EPG_REFRESH_MAX_DELAY_MS = 5 * 60_000;
/**
 * While a channel that had a programme shows none (a gap in its guide), the
 * next programme's start is unknown: poll at the old one-minute pace.
 */
export const EPG_REFRESH_GAP_DELAY_MS = 60_000;
/** Lets the guide's next programme start before it is looked up. */
export const EPG_REFRESH_BOUNDARY_GRACE_MS = 1_500;

/**
 * Delay until the current-programme map can next change: the earliest end
 * among the listed programmes, measured in the provider's EPG clock.
 * A programme that has already ended retries after the minimum delay.
 * Without any (no programmes listed) the maximum applies;
 * EPG imports and source changes refetch on their own events. `hasGaps`
 * caps the wait at the gap delay.
 */
export function nextEpgRefreshDelayMs(
    epgMap: ReadonlyMap<string, EpgProgram | null>,
    providerNowMs: number,
    hasGaps = false
): number {
    const maxDelay = hasGaps
        ? EPG_REFRESH_GAP_DELAY_MS
        : EPG_REFRESH_MAX_DELAY_MS;
    let earliestStop = Number.POSITIVE_INFINITY;
    for (const program of epgMap.values()) {
        if (!program) continue;
        const stop = new Date(program.stop).getTime();
        if (!Number.isFinite(stop)) continue;
        // Ended already (the lookup raced the boundary): retry soon.
        if (stop <= providerNowMs) return EPG_REFRESH_MIN_DELAY_MS;
        earliestStop = Math.min(earliestStop, stop);
    }

    if (!Number.isFinite(earliestStop)) {
        return maxDelay;
    }

    const delay = earliestStop - providerNowMs + EPG_REFRESH_BOUNDARY_GRACE_MS;
    return Math.min(maxDelay, Math.max(EPG_REFRESH_MIN_DELAY_MS, delay));
}

/**
 * One pending refresh at a time: scheduling again replaces the previous
 * timer, so every new map moves the next refetch to its own boundary.
 */
export class EpgRefreshTimer {
    private handle?: ReturnType<typeof setTimeout>;
    private dueAt = 0;

    schedule(delayMs: number, refresh: () => void): void {
        this.cancel();
        this.dueAt = Date.now() + delayMs;
        this.handle = setTimeout(() => {
            this.handle = undefined;
            refresh();
        }, delayMs);
    }

    /**
     * Schedules unless a refresh is already due sooner. For a partial
     * update of the map: it may bring the refresh forward, never postpone
     * it, or a stream of partial updates would starve the refresh.
     */
    scheduleNoLater(delayMs: number, refresh: () => void): void {
        if (
            this.handle !== undefined &&
            this.dueAt <= Date.now() + delayMs
        ) {
            return;
        }
        this.schedule(delayMs, refresh);
    }

    cancel(): void {
        if (this.handle !== undefined) {
            clearTimeout(this.handle);
            this.handle = undefined;
        }
    }
}

/**
 * A channel that has shown no programme yet may simply be in a gap of its
 * guide (the list opened between two programmes). Keep the short poll for
 * this long before reading it as a channel the guide does not cover.
 */
export const EPG_UNKNOWN_COVERAGE_MS = 10 * 60_000;

/**
 * Remembers which channels have shown a programme, so a later `null` for
 * one of them reads as a gap in its guide. A channel that has only ever
 * answered `null` counts as a gap for `EPG_UNKNOWN_COVERAGE_MS` after its
 * first such answer, then as not covered by the guide.
 */
export class EpgGapTracker {
    // Kept across refreshes within one source scope: there a channel id
    // stands for the same guide channel, and a reset would hide a gap until
    // it shows a programme again.
    private readonly guided = new Set<string>();
    private readonly firstEmptyAt = new Map<string, number>();
    private scopeKey: string | undefined;

    /** Another set of EPG sources: ids may name other guide channels. */
    scopeTo(scopeKey: string): void {
        if (scopeKey === this.scopeKey) return;
        this.scopeKey = scopeKey;
        this.guided.clear();
        this.firstEmptyAt.clear();
    }

    /**
     * New guide data or another list: channels with no programme yet get a
     * fresh discovery window. What is known to be guided stays.
     */
    restartDiscovery(): void {
        this.firstEmptyAt.clear();
    }

    /** Records `epgMap` and reports whether any channel may be in a gap. */
    hasGaps(
        epgMap: ReadonlyMap<string, EpgProgram | null>,
        nowMs = Date.now()
    ): boolean {
        let gaps = false;
        for (const [channelId, program] of epgMap) {
            if (program) {
                this.guided.add(channelId);
                this.firstEmptyAt.delete(channelId);
                continue;
            }
            if (this.guided.has(channelId)) {
                gaps = true;
                continue;
            }
            const since = this.firstEmptyAt.get(channelId) ?? nowMs;
            this.firstEmptyAt.set(channelId, since);
            if (nowMs - since < EPG_UNKNOWN_COVERAGE_MS) gaps = true;
        }
        return gaps;
    }
}
