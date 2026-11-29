import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

export type CouchSeekBridge = Partial<
    Pick<ElectronBridgeApi, 'onEmbeddedMpvSessionUpdate' | 'seekEmbeddedMpvBy'>
>;

/** Jumps through whatever is playing, in one relative seek. */
export class CouchSeek {
    private sessionId: string | null = null;
    private readonly unsubscribe: (() => void) | undefined;

    constructor(
        private readonly doc: Document,
        private readonly bridge: CouchSeekBridge | undefined
    ) {
        this.unsubscribe = bridge?.onEmbeddedMpvSessionUpdate?.((session) => {
            if (session.status === 'playing' || session.status === 'paused') {
                this.sessionId = session.id;
            } else if (session.id === this.sessionId) {
                this.sessionId = null;
            }
        });
    }

    by(seconds: number): void {
        if (
            this.sessionId &&
            this.bridge?.seekEmbeddedMpvBy &&
            this.doc.querySelector('app-embedded-mpv-player')
        ) {
            void this.bridge.seekEmbeddedMpvBy(this.sessionId, seconds);
            return;
        }
        const video = this.doc.querySelector<HTMLVideoElement>(
            'app-web-player-view video'
        );
        // A live picture has no finite duration: nothing to jump through.
        if (!video || !Number.isFinite(video.duration)) return;
        video.currentTime = Math.min(
            Math.max(video.currentTime + seconds, 0),
            video.duration
        );
    }

    destroy(): void {
        this.unsubscribe?.();
    }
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
