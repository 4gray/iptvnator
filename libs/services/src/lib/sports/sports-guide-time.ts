import type {
    SportsGuideEvidence,
    SportsGuideResponse,
} from '@iptvnator/shared/interfaces';

function shiftEvidence(
    evidence: SportsGuideEvidence | undefined,
    offsetMs: number
): SportsGuideEvidence | undefined {
    return evidence?.atMs === undefined
        ? evidence
        : { ...evidence, atMs: evidence.atMs + offsetMs };
}

/**
 * The display form of the EPG time correction: every instant in a worker
 * answer moves by `+offset`, once, so the screen compares programme times
 * with the wall clock and never applies the offset again.
 */
export function toDisplaySportsGuide(
    guide: SportsGuideResponse,
    offsetMs: number
): SportsGuideResponse {
    if (!offsetMs) return guide;
    return {
        ...guide,
        matches: guide.matches.map((match) => ({
            ...match,
            startMs: match.startMs + offsetMs,
            evidence: shiftEvidence(match.evidence, offsetMs),
            dispute: match.dispute && {
                ...match.dispute,
                atMs: match.dispute.atMs + offsetMs,
                startMs: match.dispute.startMs + offsetMs,
                stopMs: match.dispute.stopMs + offsetMs,
            },
            showings: match.showings.map((showing) => ({
                ...showing,
                startMs: showing.startMs + offsetMs,
                stopMs: showing.stopMs + offsetMs,
                shows: showing.shows.map((show) => ({
                    ...show,
                    startMs: show.startMs + offsetMs,
                    stopMs: show.stopMs + offsetMs,
                    evidence: shiftEvidence(show.evidence, offsetMs),
                })),
            })),
        })),
    };
}

/** Local midnight of the day `offsetDays` away from `nowMs`, and the next one. */
export function sportsDayWindow(
    nowMs: number,
    offsetDays: number
): { fromMs: number; toMs: number } {
    const from = new Date(nowMs);
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() + offsetDays);
    const to = new Date(from);
    // Calendar arithmetic, so a DST day is 23 or 25 hours long.
    to.setDate(to.getDate() + 1);
    return { fromMs: from.getTime(), toMs: to.getTime() };
}
