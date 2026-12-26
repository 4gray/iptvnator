import type { LiveSubtitleVoiceClip } from './live-subtitle-protocol';

/** A line that could not start this long after it was due is skipped. */
const MAX_LAG_SECONDS = 4;
/** Spoken lines this far behind the playhead are dropped. */
const KEEP_BEHIND_SECONDS = 30;
/** Most speech kept at once; a film is heard minutes ahead. */
const MAX_STORED_SECONDS = 20 * 60;

interface Entry {
    readonly clip: LiveSubtitleVoiceClip;
    /** Media time from which the line may start: its phrase, or its arrival. */
    due: number;
    spoken: boolean;
}

/**
 * The spoken lines of one playback, ordered by the start of their phrase,
 * and the decision which one is spoken next. One line is spoken at a time:
 * a line that is due while another still runs waits for it, and is skipped
 * when the wait gets long, so the voice never trails far behind the picture.
 */
export class LiveSubtitleVoiceQueue {
    private entries: Entry[] = [];
    private storedSeconds = 0;

    get size(): number {
        return this.entries.length;
    }

    clear(): void {
        this.entries = [];
        this.storedSeconds = 0;
    }

    /** Stores a line that arrived while the playhead was at `now`. */
    add(clip: LiveSubtitleVoiceClip, now: number): void {
        // A phrase heard again replaces what it overlaps by more than half.
        this.entries = this.entries.filter(({ clip: old }) => {
            const overlap =
                Math.min(old.end, clip.end) - Math.max(old.start, clip.start);
            return overlap <= (old.end - old.start) / 2;
        });
        this.entries.push({
            clip,
            due: Math.max(clip.start, now),
            spoken: false,
        });
        this.entries.sort((a, b) => a.clip.start - b.clip.start);
        this.storedSeconds = this.entries.reduce(
            (sum, entry) => sum + seconds(entry.clip),
            0
        );
        // What is farthest ahead is heard again when playback gets there.
        while (
            this.storedSeconds > MAX_STORED_SECONDS &&
            this.entries.length > 1
        ) {
            const dropped = this.entries.pop();
            this.storedSeconds -= dropped ? seconds(dropped.clip) : 0;
        }
    }

    /** The line to start speaking at `now`, or `null`; it is not offered again. */
    take(now: number): LiveSubtitleVoiceClip | null {
        for (const entry of this.entries) {
            // A line that arrived late may be due after the one behind it.
            if (entry.due > now || entry.spoken) {
                continue;
            }
            entry.spoken = true;
            if (now - entry.due <= MAX_LAG_SECONDS) {
                return entry.clip;
            }
        }
        return null;
    }

    /** After a seek to `now`: lines from there on are spoken (again). */
    rewind(now: number): void {
        for (const entry of this.entries) {
            entry.due = entry.clip.start;
            entry.spoken = entry.clip.end <= now;
        }
    }

    prune(playhead: number): void {
        const cutoff = playhead - KEEP_BEHIND_SECONDS;
        if (this.entries.length > 0 && this.entries[0].clip.end < cutoff) {
            this.entries = this.entries.filter(
                (entry) => entry.clip.end >= cutoff
            );
            this.storedSeconds = this.entries.reduce(
                (sum, entry) => sum + seconds(entry.clip),
                0
            );
        }
    }
}

function seconds(clip: LiveSubtitleVoiceClip): number {
    return clip.pcm.length / clip.sampleRate;
}
