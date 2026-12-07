import { EpgProgram } from '@iptvnator/shared/interfaces';

/** Refetch no sooner than this after a boundary, so a burst never loops. */
export const EPG_REFRESH_MIN_DELAY_MS = 15_000;
/** Refetch at least this often, for lists whose programmes are all long. */
export const EPG_REFRESH_MAX_DELAY_MS = 10 * 60_000;
/** Lets the guide's next programme start before it is looked up. */
export const EPG_REFRESH_BOUNDARY_GRACE_MS = 1_500;

/**
 * Delay until the current-programme map can next change: the earliest end
 * among the listed programmes, measured in the provider's EPG clock.
 * Without one (no programmes, or all already ended) the maximum applies;
 * EPG imports and source changes refetch on their own events.
 */
export function nextEpgRefreshDelayMs(
    epgMap: ReadonlyMap<string, EpgProgram | null>,
    providerNowMs: number
): number {
    let earliestStop = Number.POSITIVE_INFINITY;
    for (const program of epgMap.values()) {
        if (!program) continue;
        const stop = new Date(program.stop).getTime();
        if (Number.isFinite(stop) && stop > providerNowMs) {
            earliestStop = Math.min(earliestStop, stop);
        }
    }

    if (!Number.isFinite(earliestStop)) {
        return EPG_REFRESH_MAX_DELAY_MS;
    }

    const delay = earliestStop - providerNowMs + EPG_REFRESH_BOUNDARY_GRACE_MS;
    return Math.min(
        EPG_REFRESH_MAX_DELAY_MS,
        Math.max(EPG_REFRESH_MIN_DELAY_MS, delay)
    );
}

/**
 * One pending refresh at a time: scheduling again replaces the previous
 * timer, so every new map moves the next refetch to its own boundary.
 */
export class EpgRefreshTimer {
    private handle?: ReturnType<typeof setTimeout>;

    schedule(delayMs: number, refresh: () => void): void {
        this.cancel();
        this.handle = setTimeout(() => {
            this.handle = undefined;
            refresh();
        }, delayMs);
    }

    cancel(): void {
        if (this.handle !== undefined) {
            clearTimeout(this.handle);
            this.handle = undefined;
        }
    }
}
