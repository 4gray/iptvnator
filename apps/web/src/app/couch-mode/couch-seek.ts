import { SEEK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';

/**
 * Asks the player to jump, in one relative seek. Which player (several may be
 * on screen) and whether its content can seek are for the players to decide.
 */
export function requestSeek(doc: Document, seconds: number): void {
    doc.dispatchEvent(
        new CustomEvent(SEEK_REQUEST_EVENT, {
            cancelable: true,
            detail: { seconds },
        })
    );
}

/**
 * Counts quick presses of one arrow and asks for the matching jump once they
 * stop: one press for the shortest, two for the next, and so on.
 */
export class CouchArrowPresses {
    private pending: {
        direction: 1 | -1;
        count: number;
        timer: ReturnType<typeof setTimeout>;
    } | null = null;

    constructor(
        private readonly jumps: readonly number[],
        private readonly multiPressMs: number,
        private readonly seekBy: (seconds: number) => void
    ) {}

    press(direction: 1 | -1): void {
        if (this.pending && this.pending.direction !== direction) this.flush();
        const count = (this.pending?.count ?? 0) + 1;
        clearTimeout(this.pending?.timer);
        this.pending = {
            direction,
            count,
            timer: setTimeout(() => this.flush(), this.multiPressMs),
        };
        if (count >= this.jumps.length) this.flush();
    }

    cancel(): void {
        clearTimeout(this.pending?.timer);
        this.pending = null;
    }

    private flush(): void {
        if (!this.pending) return;
        const { direction, count } = this.pending;
        this.cancel();
        this.seekBy(direction * this.jumps[count - 1]);
    }
}
