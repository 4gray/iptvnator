import {
    type LiveSubtitleCue,
    LiveSubtitleCueStore,
} from '@iptvnator/playback/util';

/** A phrase that arrives after the picture passed it is still shown, later. */
const LATE_TOLERANCE_SECONDS = 0.3;
const DROP_LATE_AFTER_SECONDS = 20;
const LATE_CHARACTERS_PER_SECOND = 17;
const SHORTEST_LINE_SECONDS = 1.5;

/**
 * Phrases the engine returns after the picture has passed them: each is
 * shown when it arrives, or right after the late one before it, for as long
 * as it takes to read. The session keeps the phrase at its true time as
 * well, so going back shows it with the speech.
 */
export class LiveSubtitleLateLines {
    private readonly cues = new LiveSubtitleCueStore();
    /** Where the next line goes, so late ones queue instead of piling up. */
    private cursor = 0;

    static isLate(start: number, now: number): boolean {
        return start < now - LATE_TOLERANCE_SECONDS;
    }

    add(now: number, start: number, end: number, text: string): void {
        if (end < now - DROP_LATE_AFTER_SECONDS) {
            return;
        }
        const from = Math.max(now, this.cursor);
        const seconds = Math.min(
            Math.max(end - start, SHORTEST_LINE_SECONDS),
            Math.max(
                SHORTEST_LINE_SECONDS,
                text.length / LATE_CHARACTERS_PER_SECOND
            )
        );
        this.cursor = from + seconds;
        this.cues.add(from, from + seconds, text);
    }

    activeAt(time: number): LiveSubtitleCue | null {
        return this.cues.activeAt(time);
    }

    prune(time: number): void {
        this.cues.prune(time);
    }

    clear(): void {
        this.cues.clear();
        this.cursor = 0;
    }
}
