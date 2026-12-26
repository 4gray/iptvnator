/** A cue as shown: one block of at most a few lines. */
export interface LiveSubtitleCue {
    readonly start: number;
    readonly end: number;
    readonly text: string;
}

/** Longer text than this is shown as two cues, one after the other. */
const SPLIT_ABOVE_CHARACTERS = 96;
/** Shortest time a cue stays up, so that a short phrase can be read. */
const MIN_DISPLAY_SECONDS = 1.2;
const READING_CHARACTERS_PER_SECOND = 17;
/** How long past its last word a cue may stay when nothing follows. */
const MAX_LINGER_SECONDS = 2.5;
/** Cues this far behind the playhead are dropped (live runs for hours). */
const KEEP_BEHIND_SECONDS = 15 * 60;
const MAX_CUES = 4000;

/**
 * Cues of one playback, ordered by start time. Phrases arrive roughly in
 * order but not strictly (after a seek back, earlier ones come later), and a
 * phrase heard twice replaces its earlier version.
 */
export class LiveSubtitleCueStore {
    private cues: LiveSubtitleCue[] = [];

    get size(): number {
        return this.cues.length;
    }

    clear(): void {
        this.cues = [];
    }

    add(start: number, end: number, text: string): void {
        const parts = splitCue(start, end, text);
        // A new phrase replaces whatever it overlaps by more than half.
        this.cues = this.cues.filter((cue) => {
            const overlap = Math.min(cue.end, end) - Math.max(cue.start, start);
            return overlap <= (cue.end - cue.start) / 2;
        });
        this.cues.push(...parts);
        this.cues.sort((a, b) => a.start - b.start);
        if (this.cues.length > MAX_CUES) {
            this.cues = this.cues.slice(this.cues.length - MAX_CUES);
        }
    }

    /** Whether stored cues already cover more than half of this span. */
    covers(start: number, end: number): boolean {
        let covered = 0;
        for (const cue of this.cues) {
            covered += Math.max(
                0,
                Math.min(cue.end, end) - Math.max(cue.start, start)
            );
        }
        return end > start && covered > (end - start) / 2;
    }

    /** The cue to show at `time`, or `null`. */
    activeAt(time: number): LiveSubtitleCue | null {
        const cues = this.cues;
        let low = 0;
        let high = cues.length - 1;
        let index = -1;
        while (low <= high) {
            const middle = (low + high) >> 1;
            if (cues[middle].start <= time) {
                index = middle;
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }
        if (index < 0) {
            return null;
        }
        const cue = cues[index];
        const next = cues[index + 1];
        const readable = Math.max(
            MIN_DISPLAY_SECONDS,
            cue.text.length / READING_CHARACTERS_PER_SECOND
        );
        let until = Math.max(
            cue.end,
            Math.min(cue.start + readable, cue.end + MAX_LINGER_SECONDS)
        );
        if (next) {
            until = Math.min(until, next.start);
        }
        return time < until ? cue : null;
    }

    /** Start of the first cue after `time`, or `null`. */
    nextStartAfter(time: number): number | null {
        return this.cues.find((cue) => cue.start > time)?.start ?? null;
    }

    prune(playhead: number): void {
        const cutoff = playhead - KEEP_BEHIND_SECONDS;
        if (this.cues.length > 0 && this.cues[0].end < cutoff) {
            this.cues = this.cues.filter((cue) => cue.end >= cutoff);
        }
    }
}

/**
 * A long phrase becomes two cues, split at the sentence end, comma or space
 * nearest to the middle; each half gets time in proportion to its length.
 */
export function splitCue(
    start: number,
    end: number,
    text: string
): LiveSubtitleCue[] {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length <= SPLIT_ABOVE_CHARACTERS || end <= start) {
        return [{ start, end, text: clean }];
    }
    const middle = clean.length / 2;
    const splitAt =
        nearestBreak(clean, /[.!?…]\s/g, middle, clean.length * 0.3) ??
        nearestBreak(clean, /[,;:]\s/g, middle, clean.length * 0.3) ??
        nearestBreak(clean, /\s/g, middle, clean.length * 0.45);
    if (splitAt === null) {
        return [{ start, end, text: clean }];
    }
    const first = clean.slice(0, splitAt).trim();
    const second = clean.slice(splitAt).trim();
    const boundary =
        start + ((end - start) * first.length) / (first.length + second.length);
    return [
        { start, end: boundary, text: first },
        { start: boundary, end, text: second },
    ];
}

/** Index just after the match of `pattern` closest to `target`, within reach. */
function nearestBreak(
    text: string,
    pattern: RegExp,
    target: number,
    reach: number
): number | null {
    let best: number | null = null;
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const index = match.index + match[0].length - 1;
        if (
            Math.abs(index - target) <= reach &&
            (best === null ||
                Math.abs(index - target) < Math.abs(best - target))
        ) {
            best = index;
        }
    }
    return best;
}
